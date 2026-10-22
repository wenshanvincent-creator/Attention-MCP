"""Extract small code windows for offline disassembly and list vtable candidates."""
import bisect
import json
import mmap
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent
evidence = ROOT / "evidence"
info = json.loads((evidence / "static-probe.json").read_text(encoding="utf-8"))
with open(info["target"], "rb") as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as data:
    sections = info["sections"]
    def offset(rva):
        return next(s["raw"] + rva - s["rva"] for s in sections if s["rva"] <= rva < s["rva"] + s["raw_size"])
    pdata = next(s for s in sections if s["name"] == ".pdata")
    funcs = sorted(struct.unpack_from("<III", data, p)[:2] for p in range(pdata["raw"], pdata["raw"] + pdata["size"] - 11, 12))
    starts = [a for a, _ in funcs]
    def containing(rva):
        i = bisect.bisect_right(starts, rva) - 1
        assert i >= 0 and rva < funcs[i][1], hex(rva)
        return funcs[i]
    locations = {"addmsg_type":0x1072784, "text_type":0x1A81B60, "sendmsg_request_type":0x2E83E2D,
                 "sendmsg_submit":0x39EE49E, "sendmsg_task_ctor":0x39F293F,
                 "request_copy_candidate":0x2E83DD0, "request_ctor_candidate":0x39F2C00}
    results = {}
    rdata = next(s for s in sections if s["name"] == ".rdata")
    for label, address in locations.items():
        begin, end = (0x1072760, 0x1072793) if label == "addmsg_type" else containing(address)
        (evidence / f"{label}.bin").write_bytes(data[offset(begin):offset(end)])
        pointer = struct.pack("<Q", int(info["image_base"],16) + begin)
        pos = rdata["raw"]
        tables = []
        while (pos := data.find(pointer, pos, rdata["raw"] + rdata["raw_size"])) >= 0:
            slot_rva = rdata["rva"] + pos - rdata["raw"]
            tables.append({"slot_rva":hex(slot_rva), "nearby_qwords":[hex(struct.unpack_from("<Q", data, pos + i * 8)[0]) for i in range(-4, 10)]})
            pos += 8
        results[label] = {"begin":hex(begin), "end":hex(end), "size":end-begin, "boundary_source":"disassembled_leaf_return" if label == "addmsg_type" else "pdata", "vtable_candidates":tables}
    (evidence / "function-candidates.json").write_text(json.dumps(results,indent=2),encoding="utf-8")
    print(json.dumps(results,indent=2))
