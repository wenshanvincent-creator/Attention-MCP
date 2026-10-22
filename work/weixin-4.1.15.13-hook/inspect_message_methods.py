"""Extract selected already-mapped methods for bounded static disassembly."""
import json
import mmap
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parent
info = json.loads((root / 'evidence/static-probe.json').read_text())
with open(info['target'], 'rb') as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as data:
    for rva, size in [(0x1070b40, 0x250), (0x10726a0, 0x40), (0x2e1d530, 0xa0)]:
        section = next(s for s in info['sections'] if s['rva'] <= rva < s['rva'] + s['raw_size'])
        offset = section['raw'] + rva - section['rva']
        path = root / 'evidence' / f'method_{rva:x}.bin'
        path.write_bytes(data[offset:offset+size])
        result = subprocess.run([r'C:\Users\wensh\Tools\radare2\bin\radare2.exe', '-q', '-n', '-a', 'x86', '-b', '64', '-m', hex(0x180000000+rva), '-c', f'pD {size};q', str(path)], capture_output=True, text=True)
        path.with_suffix('.asm.txt').write_text(result.stdout, encoding='utf-8')
        print(result.stdout)
