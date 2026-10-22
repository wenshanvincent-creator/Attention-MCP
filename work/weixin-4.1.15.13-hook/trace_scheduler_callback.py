"""Offline xrefs to the observed native text callback and service dispatcher."""
import bisect
import json
import mmap
from pathlib import Path
import struct

root = Path(__file__).resolve().parent
info = json.loads((root/'evidence/static-probe.json').read_text())
targets = {0x19d1380:'normal_text_callback', 0x31b3f0:'service_dispatch', 0x17a1db0:'text_batch_send',
    0x91123e8:'text_callable_table'}
results = []
with open(info['target'],'rb') as file, mmap.mmap(file.fileno(),0,access=mmap.ACCESS_READ) as data:
    pdata = next(s for s in info['sections'] if s['name']=='.pdata')
    functions = sorted(struct.unpack_from('<III',data,p)[:2] for p in range(pdata['raw'],pdata['raw']+pdata['size']-11,12))
    starts = [a for a,b in functions]
    for section in info['sections']:
        if not section['executable']: continue
        for opcode in [b'\x48\x8d',b'\x4c\x8d',b'\xe8']:
            pos=section['raw']; end=pos+section['raw_size']
            while (pos:=data.find(opcode,pos,end-7))>=0:
                here=pos; pos+=len(opcode)
                if len(opcode)==2 and data[here+2]&0xc7 != 5: continue
                size,disp=(5,1) if len(opcode)==1 else (7,3)
                rva=section['rva']+here-section['raw']
                target=rva+size+struct.unpack_from('<i',data,here+disp)[0]
                if target not in targets: continue
                index=bisect.bisect_right(starts,rva)-1
                fn=functions[index] if index>=0 and rva<functions[index][1] else None
                results.append({'target':targets[target],'target_rva':hex(target),'instruction_rva':hex(rva),
                    'kind':'direct_call' if size==5 else 'rip_relative_address',
                    'function_rva':hex(fn[0]) if fn else None})
(root/'evidence/scheduler-callback-xrefs.json').write_text(json.dumps(results,indent=2),encoding='utf-8')
print(json.dumps({'counts':{name:sum(r['target']==name for r in results) for name in targets.values()},
    'text_callback_and_batch_refs':[r for r in results if r['target']!='service_dispatch']},indent=2))
