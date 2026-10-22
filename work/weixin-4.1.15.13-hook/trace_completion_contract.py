"""Offline references to the verified completion state global and copy routine."""
import bisect
import json
import mmap
from pathlib import Path
import struct

root = Path(__file__).resolve().parent
info = json.loads((root/'evidence/static-probe.json').read_text())
targets = {0xb9122b0:'completion_registry', 0x5f2b0:'completion_copy',
           0x19d0bc0:'text_submit', 0x4fc3500:'crashing_timer_callback'}
refs = []
with open(info['target'],'rb') as file, mmap.mmap(file.fileno(),0,access=mmap.ACCESS_READ) as data:
    pd = next(s for s in info['sections'] if s['name']=='.pdata')
    functions = sorted(struct.unpack_from('<III',data,p)[:2] for p in
                       range(pd['raw'],pd['raw']+pd['size']-11,12))
    starts = [a for a,b in functions]
    state_candidates = set()
    for section in info['sections']:
        if not section['executable']: continue
        # Known shared-state layout: 0x18 allocation, bool object at allocation+0x10.
        for reg in range(8):
            pattern = bytes((0xc6,0x40+reg,0x10,0))
            pos, end = section['raw'], section['raw']+section['raw_size']
            while (pos := data.find(pattern,pos,end)) >= 0:
                rva = section['rva']+pos-section['raw']; pos += 4
                i = bisect.bisect_right(starts,rva)-1
                if i < 0 or rva >= functions[i][1]: continue
                a,b = functions[i]
                start = section['raw']+a-section['rva']
                if b-a < 0x4000 and b'\xb9\x18\x00\x00\x00' in data[start:start+b-a]:
                    state_candidates.add(a)
        for opcode in (b'\x48\x8d',b'\x4c\x8d',b'\xe8'):
            pos, end = section['raw'], section['raw']+section['raw_size']
            while (pos := data.find(opcode,pos,end-7)) >= 0:
                here = pos; pos += len(opcode)
                if len(opcode)==2 and data[here+2]&0xc7 != 5: continue
                size, disp = (5,1) if len(opcode)==1 else (7,3)
                rva = section['rva']+here-section['raw']
                target = rva+size+struct.unpack_from('<i',data,here+disp)[0]
                if target not in targets: continue
                i = bisect.bisect_right(starts,rva)-1
                fn = functions[i] if i >= 0 and rva < functions[i][1] else None
                refs.append({'target':targets[target],'instruction_rva':hex(rva),
                             'function_rva':hex(fn[0]) if fn else None,
                             'kind':'call' if size==5 else 'address'})
(root/'evidence/completion-contract-xrefs.json').write_text(json.dumps(refs,indent=2),encoding='utf-8')
(root/'evidence/completion-state-constructor-candidates.json').write_text(
    json.dumps([hex(a) for a in sorted(state_candidates)],indent=2),encoding='utf-8')
print(json.dumps({'counts':{name:sum(r['target']==name for r in refs) for name in targets.values()},
                  'shared_state_candidate_count':len(state_candidates),
                  'first_shared_state_candidates':[hex(a) for a in sorted(state_candidates)[:8]]},indent=2))
