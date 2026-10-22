"""Find sync-related diagnostic strings and their candidate code references."""
import bisect
import json
import mmap
import re
import struct
from pathlib import Path

root = Path(__file__).resolve().parent
out = root / 'evidence'
info = json.loads((out / 'static-probe.json').read_text())
with open(info['target'], 'rb') as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as data:
    sections = info['sections']
    def rva_at(offset):
        return next(s['rva']+offset-s['raw'] for s in sections if s['raw'] <= offset < s['raw']+s['raw_size'])
    def offset_at(rva):
        return next(s['raw']+rva-s['rva'] for s in sections if s['rva'] <= rva < s['rva']+s['raw_size'])
    ps = next(s for s in sections if s['name'] == '.pdata')
    funcs = sorted(struct.unpack_from('<III',data,p)[:2] for p in range(ps['raw'], ps['raw']+ps['size']-11,12))
    starts = [a for a,_ in funcs]
    targets = {}
    for m in re.finditer(rb'(?i)(?:syncmodmsg|syncaddmsg|onaddmsg|onrecvmsg|processaddmsg|syncmsg|syncbatch|addmsglist|processsync|synccmd|onnewmsg|addmsg)', data):
        start = data.rfind(b'\0', max(0,m.start()-200),m.start())+1
        end = data.find(b'\0',m.end(),m.end()+300)
        if end < 0: continue
        raw = data[start:end]
        if not all(32 <= c <= 126 for c in raw): continue
        targets[rva_at(start)] = {'text': raw.decode('ascii'), 'references': []}
    pattern = re.compile(rb'[\x40-\x4f]?(?:\x0f[\x10\x28\x6f]|[\x8b\x8d])[\x05\x0d\x15\x1d\x25\x2d\x35\x3d].{4}',re.DOTALL)
    for section in sections:
        if not section['executable']: continue
        for m in pattern.finditer(data,section['raw'],section['raw']+section['raw_size']):
            rva = rva_at(m.start())
            target = rva+len(m.group())+struct.unpack_from('<i',data,m.end()-4)[0]
            if target not in targets: continue
            i = bisect.bisect_right(starts,rva)-1
            function = funcs[i] if i >= 0 and rva < funcs[i][1] else None
            item = {'rva':hex(rva),'function':[hex(a) for a in function] if function else None}
            if function and function[1]-function[0] < 65536:
                path = out / ('sync_'+hex(function[0])+'.bin')
                path.write_bytes(data[offset_at(function[0]):offset_at(function[1])])
                item['slice'] = path.name
            targets[target]['references'].append(item)
    (out/'sync-anchors.json').write_text(json.dumps({hex(k):v for k,v in targets.items()},indent=2),encoding='utf-8')
    print(json.dumps({hex(k):v for k,v in targets.items()},indent=2))
