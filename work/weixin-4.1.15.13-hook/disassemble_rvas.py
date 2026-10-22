"""Disassemble only .pdata-bounded functions selected by RVA."""
import bisect
import json
import mmap
from pathlib import Path
import struct
import subprocess
import sys

root=Path(__file__).resolve().parent
out=root/'evidence'
info=json.loads((out/'static-probe.json').read_text())
with open(info['target'],'rb') as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as data:
    ss=info['sections']; ps=next(s for s in ss if s['name']=='.pdata')
    fs=sorted(struct.unpack_from('<III',data,p)[:2] for p in range(ps['raw'],ps['raw']+ps['size']-11,12)); starts=[a for a,_ in fs]
    def offset(rva):return next(s['raw']+rva-s['rva'] for s in ss if s['rva']<=rva<s['rva']+s['raw_size'])
    for arg in sys.argv[1:]:
        parts=arg.split(':');rva=int(parts[0],0);i=bisect.bisect_right(starts,rva)-1
        if len(parts)==2:
            begin,end=rva,rva+int(parts[1],0)
        else:
            assert i>=0 and rva<fs[i][1], 'No verified function boundary; use explicit bounded slice only for a verified call target'
            begin,end=fs[i]
        assert end-begin<0x10000
        path=out/f'function_{begin:x}.bin';path.write_bytes(data[offset(begin):offset(end)])
        result=subprocess.run([r'C:\Users\wensh\Tools\radare2\bin\radare2.exe','-q','-n','-a','x86','-b','64','-m',hex(0x180000000+begin),'-c',f'pD {end-begin};q',str(path)],capture_output=True,text=True,check=True)
        path.with_suffix('.asm.txt').write_text(result.stdout,encoding='utf-8')
        print(json.dumps({'rva':hex(begin),'size':end-begin,'assembly':str(path.with_suffix('.asm.txt'))}))
