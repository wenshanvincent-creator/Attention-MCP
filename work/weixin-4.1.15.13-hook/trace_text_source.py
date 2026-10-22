"""Map references to the type-identified TextMessageSendSource vtable."""
import bisect
import json
import mmap
import struct
from pathlib import Path

root=Path(__file__).resolve().parent
out=root/'evidence'
info=json.loads((out/'static-probe.json').read_text())
with open(info['target'],'rb') as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as data:
    ss=info['sections']; ps=next(s for s in ss if s['name']=='.pdata')
    fs=sorted(struct.unpack_from('<III',data,p)[:2] for p in range(ps['raw'],ps['raw']+ps['size']-11,12)); starts=[a for a,_ in fs]
    def offset(rva):return next(s['raw']+rva-s['rva'] for s in ss if s['rva']<=rva<s['rva']+s['raw_size'])
    results=[]
    for section in ss:
        if not section['executable']:continue
        for opcode in [b'\x48\x8d',b'\x4c\x8d']:
            pos=section['raw']; end=pos+section['raw_size']
            while (pos:=data.find(opcode,pos,end))>=0:
                here=pos;pos+=2
                if data[here+2]&0xc7!=0x05:continue
                rva=section['rva']+here-section['raw']
                if rva+7+struct.unpack_from('<i',data,here+3)[0]!=0x8e53588:continue
                i=bisect.bisect_right(starts,rva)-1
                fn=fs[i] if i>=0 and rva<fs[i][1] else None
                item={'reference':hex(rva),'function':[hex(x) for x in fn] if fn else None}
                if fn:
                    path=out/f'text_source_{fn[0]:x}.bin';path.write_bytes(data[offset(fn[0]):offset(fn[1])]);item['slice']=path.name
                results.append(item)
    (out/'text-source-xrefs.json').write_text(json.dumps(results,indent=2))
    print(json.dumps(results,indent=2))
