"""Read-only PE triage and bounded string/RIP-reference lookup; no process access."""
import bisect
import hashlib
import json
import mmap
import re
import struct
from pathlib import Path

TARGET = Path(r"C:\Program Files\Tencent\Weixin\4.1.15.13\Weixin.dll")
OUT = Path(__file__).resolve().parent / "evidence" / "static-probe.json"

with TARGET.open("rb") as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as data:
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    machine, count = struct.unpack_from("<HH", data, pe + 4)
    opt_size = struct.unpack_from("<H", data, pe + 20)[0]
    opt = pe + 24
    assert data[pe:pe+4] == b"PE\0\0" and struct.unpack_from("<H", data, opt)[0] == 0x20B
    base = struct.unpack_from("<Q", data, opt + 24)[0]
    sections = []
    for i in range(count):
        off = opt + opt_size + i * 40
        name = data[off:off+8].split(b"\0")[0].decode("ascii")
        size, rva, raw_size, raw = struct.unpack_from("<IIII", data, off + 8)
        flags = struct.unpack_from("<I", data, off + 36)[0]
        sections.append(dict(name=name, rva=rva, size=size, raw=raw, raw_size=raw_size, executable=bool(flags & 0x20000000)))

    def file_offset(rva):
        for section in sections:
            if section["rva"] <= rva < section["rva"] + section["raw_size"]:
                return section["raw"] + rva - section["rva"]
        raise ValueError(f"RVA outside file-backed sections: {rva:x}")

    def rva_at(offset):
        for section in sections:
            if section["raw"] <= offset < section["raw"] + section["raw_size"]:
                return section["rva"] + offset - section["raw"]
        return offset

    def cstring(offset):
        end = data.find(b"\0", offset, offset + 1024)
        return data[offset:end].decode("ascii", errors="replace") if end >= 0 else "<unterminated>"

    dirs = [struct.unpack_from("<II", data, opt + 112 + i * 8) for i in range(16)]
    imports = []
    off = file_offset(dirs[1][0])
    while any(struct.unpack_from("<IIIII", data, off)):
        original, _, _, name, thunk = struct.unpack_from("<IIIII", data, off)
        entry = dict(module=cstring(file_offset(name)), functions=[])
        p = file_offset(original or thunk)
        while (value := struct.unpack_from("<Q", data, p)[0]):
            entry["functions"].append(f"ordinal:{value & 0xFFFF}" if value >> 63 else cstring(file_offset(value) + 2))
            p += 8
        imports.append(entry)
        off += 20
    exports = []
    if dirs[0][0]:
        off = file_offset(dirs[0][0])
        n = struct.unpack_from("<I", data, off + 24)[0]
        names = file_offset(struct.unpack_from("<I", data, off + 32)[0])
        exports = [cstring(file_offset(struct.unpack_from("<I", data, names + i * 4)[0])) for i in range(n)]
    delayed_imports = []
    if dirs[13][0]:
        off = file_offset(dirs[13][0])
        while any(struct.unpack_from("<8I", data, off)):
            attrs, name, _, _, names_rva, _, _, _ = struct.unpack_from("<8I", data, off)
            assert attrs & 1, "Expected RVA-based delay import descriptor"
            entry = dict(module=cstring(file_offset(name)), functions=[])
            p = file_offset(names_rva)
            while (value := struct.unpack_from("<Q", data, p)[0]):
                entry["functions"].append(f"ordinal:{value & 0xFFFF}" if value >> 63 else cstring(file_offset(value) + 2))
                p += 8
            delayed_imports.append(entry)
            off += 32

    pdata, pdata_size = dirs[3]
    pdata_off = file_offset(pdata)
    functions = [struct.unpack_from("<III", data, p)[:2] for p in range(pdata_off, pdata_off + pdata_size - 11, 12)]
    functions.sort()
    starts = [begin for begin, _ in functions]

    def function_at(rva):
        i = bisect.bisect_right(starts, rva) - 1
        return functions[i] if i >= 0 and rva < functions[i][1] else None

    anchors = {}
    targets = {}
    for name in ["TextMessageSendSource", "MessageSendSource", "micromsg.AddMsg", "AddMsg", "newsendmsg", "SendMsgRequestNew", "MicroMsgRequestNew"]:
        hits = []
        pos = 0
        while len(hits) < 30:
            pos = data.find(name.encode(), pos)
            if pos < 0:
                break
            rva = rva_at(pos)
            previous_zero = data.rfind(b"\0", max(0, pos - 256), pos)
            start = previous_zero + 1 if previous_zero >= 0 else pos
            hits.append(dict(rva=hex(rva), text=cstring(pos), string_start_rva=hex(rva_at(start)), full_text=cstring(start)))
            for target in {rva, rva_at(start)}:
                targets.setdefault(target, []).append(name)
            pos += len(name)
        anchors[name] = dict(strings=hits, references=[], data_pointer_references=[])
    for target, labels in targets.items():
        pointer = struct.pack("<Q", base + target)
        pos = 0
        while (pos := data.find(pointer, pos)) >= 0:
            for name in labels:
                anchors[name]["data_pointer_references"].append(dict(pointer_rva=hex(rva_at(pos)), target_rva=hex(target)))
            pos += 8

    # Candidate RIP-relative address/vector loads; validate instruction boundaries with a disassembler.
    pattern = re.compile(rb"[\x40-\x4f]?(?:\x0f[\x10\x28\x6f]|[\x8b\x8d])[\x05\x0d\x15\x1d\x25\x2d\x35\x3d].{4}", re.DOTALL)
    for section in sections:
        if not section["executable"]:
            continue
        for match in pattern.finditer(data, section["raw"], section["raw"] + section["raw_size"]):
            rva = rva_at(match.start())
            target = rva + len(match.group()) + struct.unpack_from("<i", data, match.end() - 4)[0]
            if target not in targets:
                continue
            function = function_at(rva)
            item = dict(instruction_candidate_rva=hex(rva), target_rva=hex(target), bytes=match.group().hex(), function_range=[hex(x) for x in function] if function else None)
            for name in targets[target]:
                anchors[name]["references"].append(item)

    old_addresses = {}
    for label, rva in {"send_message": 0x1677A30, "sync_batch_processor": 0x16D5180, "dispatcher": 0x4D93DB0}.items():
        function = function_at(rva)
        old_addresses[label] = dict(rva=hex(rva), is_function_start=rva in starts, containing_function=[hex(x) for x in function] if function else None)
    result = dict(target=str(TARGET), sha256=hashlib.sha256(data).hexdigest(), machine=hex(machine), image_base=hex(base), file_size=len(data), sections=sections, imports=imports, delayed_imports=delayed_imports, exports=exports, runtime_function_entries=len(functions), anchors=anchors, old_4_1_10_27_addresses=old_addresses, limitation="Static candidates only. No disassembly, process injection, message capture, or sends performed.")
    OUT.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"sha256":result["sha256"], "machine":result["machine"], "image_base":hex(base), "import_modules":len(imports), "export_count":len(exports), "runtime_functions":len(functions), "anchors":{k:{"string_count":len(v["strings"]),"reference_count":len(v["references"]),"references":v["references"][:8]} for k,v in anchors.items()}, "old_addresses":old_addresses}, ensure_ascii=False))
