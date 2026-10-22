"""Find static references to type-identified vtables. No runtime access."""
import bisect
import json
import mmap
import re
import struct
from pathlib import Path

ROOT=Path(__file__).resolve().parent
OUT=ROOT/"evidence"
info=json.loads((OUT/"static-probe.json").read_text(encoding="utf-8"))
targets={0x8FC0EC8:"addmsg_vtable",0x93D4EC8:"request_vtable"}
with open(info["target"],"rb") as file, mmap.mmap(file.fileno(),0,access=mmap.ACCESS_READ) as data:
    sections=info["sections"]
    def offset(rva):
        return next(s["raw"]+rva-s["rva"] for s in sections if s["rva"]<=rva<s["rva"]+s["raw_size"])
    ps=next(s for s in sections if s["name"]==".pdata")
    funcs=sorted(struct.unpack_from("<III",data,p)[:2] for p in range(ps["raw"],ps["raw"]+ps["size"]-11,12))
    starts=[a for a,_ in funcs]
    found=[]
    pattern=re.compile(rb"[\x48\x4c]\x8d[\x05\x0d\x15\x1d\x25\x2d\x35\x3d].{4}",re.DOTALL)
    for section in sections:
        if not section["executable"]:continue
        for match in pattern.finditer(data,section["raw"],section["raw"]+section["raw_size"]):
            rva=section["rva"]+match.start()-section["raw"]
            target=rva+7+struct.unpack_from("<i",data,match.start()+3)[0]
            if target not in targets:continue
            i=bisect.bisect_right(starts,rva)-1
            function=funcs[i] if i>=0 and rva<funcs[i][1] else None
            item={"label":targets[target],"reference_rva":hex(rva),"function":[hex(x) for x in function] if function else None}
            if function:
                name=targets[target]+"_"+hex(function[0])
                (OUT/(name+".bin")).write_bytes(data[offset(function[0]):offset(function[1])])
                item["slice"]=name+".bin"
            found.append(item)
    (OUT/"vtable-xrefs.json").write_text(json.dumps(found,indent=2),encoding="utf-8")
    print(json.dumps(found,indent=2))
    call_targets={0x1070AB0:"addmsg_ctor",0x106E1E0:"addmsg_initialization_candidate",0x1071310:"addmsg_parse_candidate",0x10712B0:"addmsg_new",0x39F28C0:"send_task_builder",0x2E83940:"send_request_copy"}
    calls=[]
    for section in sections:
        if not section["executable"]:continue
        for match in re.finditer(rb"\xe8.{4}",data[section["raw"]:section["raw"]+section["raw_size"]],re.DOTALL):
            rva=section["rva"]+match.start()
            target=rva+5+struct.unpack_from("<i",match.group(),1)[0]
            if target not in call_targets:continue
            i=bisect.bisect_right(starts,rva)-1
            function=funcs[i] if i>=0 and rva<funcs[i][1] else None
            item={"target":call_targets[target],"call_rva":hex(rva),"function":[hex(x) for x in function] if function else None,"validation":"byte candidate; instruction boundary not yet checked"}
            if function and function[1]-function[0]<65536:
                name="caller_"+hex(function[0])+".bin"
                (OUT/name).write_bytes(data[offset(function[0]):offset(function[1])])
                item["slice"]=name
            calls.append(item)
    (OUT/"call-candidates.json").write_text(json.dumps(calls,indent=2),encoding="utf-8")
    print(json.dumps({"call_candidates":calls},indent=2))
