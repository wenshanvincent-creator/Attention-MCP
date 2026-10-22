"""Locate direct call candidates to verified message-copy functions."""
import bisect
import json
import mmap
import struct
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parent
out = root/'evidence'
info = json.loads((out/'static-probe.json').read_text())
targets = {0x6f4c70:'text_source_factory',0x766680:'text_source_constructor'}
with open(info['target'],'rb') as f, mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as data:
    ss=info['sections']
    def offset(rva):
        return next(s['raw']+rva-s['rva'] for s in ss if s['rva']<=rva<s['rva']+s['raw_size'])
    ps=next(s for s in ss if s['name']=='.pdata')
    fs=sorted(struct.unpack_from('<III',data,p)[:2] for p in range(ps['raw'],ps['raw']+ps['size']-11,12))
    starts=[a for a,_ in fs]
    results=[]
    for section in ss:
        if not section['executable']:continue
        pos=section['raw']; end=pos+section['raw_size']
        while (pos:=data.find(b'\xe8',pos,end))>=0:
            rva=section['rva']+pos-section['raw']
            target=rva+5+struct.unpack_from('<i',data,pos+1)[0]
            pos+=1
            if target not in targets:continue
            i=bisect.bisect_right(starts,rva)-1
            fn=fs[i] if i>=0 and rva<fs[i][1] else None
            item={'target':targets[target],'call':hex(rva),'function':[hex(a) for a in fn] if fn else None,'validated':False}
            if fn and fn[1]-fn[0]<0x10000:
                path=out/f'copy_caller_{fn[0]:x}.bin'
                path.write_bytes(data[offset(fn[0]):offset(fn[1])])
                item['slice']=path.name
            results.append(item)
    (out/'text-factory-callers.json').write_text(json.dumps(results,indent=2))
    print(json.dumps(results,indent=2))
