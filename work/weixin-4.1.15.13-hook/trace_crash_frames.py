"""Bounded fixed-stack frame reconstruction, anchored at the verified throw call.

This is not a general Windows unwinder. Reject chained/dynamic/unsupported frames;
read only return addresses and PE unwind records, never application strings.
"""
import bisect
import json
import mmap
from pathlib import Path
import struct

root = Path(__file__).resolve().parent
info = json.loads((root/'evidence/static-probe.json').read_text())
meta = json.loads((root/'evidence/Weixin.exe.30016.metadata.json').read_text())
base = int(next(m['base'] for m in meta['modules'] if m['name']=='Weixin.dll'), 16)
origin = int(meta['registers']['rsp']['address'], 16)
dump = Path.home()/'AppData/Local/CrashDumps/Weixin.exe.30016.dmp'
with open(info['target'], 'rb') as image_file, open(dump, 'rb') as dump_file, \
        mmap.mmap(image_file.fileno(), 0, access=mmap.ACCESS_READ) as pe, \
        mmap.mmap(dump_file.fileno(), 0, access=mmap.ACCESS_READ) as data:
    def raw(rva):
        return next(s['raw']+rva-s['rva'] for s in info['sections']
                    if s['rva'] <= rva < s['rva']+s['raw_size'])
    pd = next(s for s in info['sections'] if s['name']=='.pdata')
    functions = sorted(struct.unpack_from('<III', pe, p) for p in
                       range(pd['raw'], pd['raw']+pd['size']-11, 12))
    starts = [f[0] for f in functions]
    def function(rva):
        i = bisect.bisect_right(starts, rva)-1
        if i < 0 or rva >= functions[i][1]:
            raise ValueError('No PE function boundary')
        return functions[i]
    count, directory = struct.unpack_from('<II', data, 8)
    streams = {struct.unpack_from('<III',data,directory+i*12)[0]:
               struct.unpack_from('<III',data,directory+i*12)[1:] for i in range(count)}
    ranges = []
    if 5 in streams:
        _, loc = streams[5]
        for i in range(struct.unpack_from('<I',data,loc)[0]):
            a, n, p = struct.unpack_from('<QII',data,loc+4+i*16)
            ranges.append((a,a+n,p))
    if 9 in streams:
        _, loc = streams[9]
        n, p = struct.unpack_from('<QQ',data,loc)
        for i in range(n):
            a, size = struct.unpack_from('<QQ',data,loc+16+i*16)
            ranges.append((a,a+size,p)); p += size
    def word(address):
        if not origin <= address <= origin+0x8000:
            raise ValueError('Bounded stack window exhausted')
        a, _, p = next(r for r in ranges if r[0] <= address and address+8 <= r[1])
        return struct.unpack_from('<Q',data,p+address-a)[0]
    def numeric(address, fmt):
        size = struct.calcsize(fmt)
        region = next((r for r in ranges if r[0] <= address and address+size <= r[1]), None)
        return struct.unpack_from(fmt,data,region[2]+address-region[0])[0] if region else None
    def frame_size(rva):
        begin, end, unwind = function(rva)
        p = raw(unwind)
        version_flags, prolog, n, frame = struct.unpack_from('<BBBB',pe,p)
        if version_flags & 7 != 1 or version_flags >> 3 & 4:
            raise ValueError('Unsupported unwind version/chained frame')
        if rva-begin < prolog:
            raise ValueError('PC inside prologue')
        total, i = 0, 0
        while i < n:
            _, encoded = struct.unpack_from('<BB',pe,p+4+2*i)
            op, arg = encoded & 15, encoded >> 4
            i += 1
            if op == 0: total += 8
            elif op == 1:
                if arg == 0:
                    total += struct.unpack_from('<H',pe,p+4+2*i)[0]*8; i += 1
                elif arg == 1:
                    total += struct.unpack_from('<I',pe,p+4+2*i)[0]; i += 2
                else: raise ValueError('Unsupported allocation')
            elif op == 2: total += arg*8+8
            elif op == 3: pass  # Fixed-stack assumption explicitly verified below.
            elif op in (4, 8): i += 1
            elif op in (5, 9): i += 2
            else: raise ValueError(f'Unsupported unwind opcode {op}')
        return begin, total
    # Slot 43 is the verified return from the throw helper in function 0x39CE60.
    assert word(origin+43*8) == base+0x39cfb4
    pc, sp = 0x39cfb4, origin+44*8
    frames = []
    for _ in range(16):
        try:
            begin, size = frame_size(pc)
            ret = word(sp+size)
            ret_rva = ret-base
            caller = function(ret_rva)[0]
            # Direct relative call must agree; indirect calls are marked unresolved.
            at = raw(ret_rva-5)
            direct = pe[at] == 0xe8
            target = ret_rva+struct.unpack_from('<i',pe,at+1)[0] if direct else None
            if direct and target != begin:
                raise ValueError(f'Direct caller targets {hex(target)}, not {hex(begin)}')
            frames.append({'function_rva':hex(begin),'pc_rva':hex(pc),
                           'stack_slot':(sp-origin)//8,'fixed_frame_bytes':size,
                           'return_slot':(sp+size-origin)//8,'caller_function_rva':hex(caller),
                           'return_rva':hex(ret_rva),'direct_call_matches':direct})
            if not direct:
                raise ValueError('Stop at indirect call; requires manual instruction validation')
            pc, sp = ret_rva, sp+size+8
        except (ValueError, StopIteration) as error:
            stop = str(error) or 'Stack bytes unavailable'
            break
    else: stop = 'Frame limit reached'
    # The first three fixed prologues are manually verified in saved disassembly.
    # 0xD82447 is the indirect invoke returning to the instrumented boundary.
    assert frames[2]['return_rva'] == '0xd8244a'
    timer = int(meta['registers']['r15']['address'],16)
    timer_vtable = numeric(timer, '<Q')
    timer_invoke = numeric(timer_vtable+0x10,'<Q') if timer_vtable else None
    task = {'timer_object':hex(timer),
            'timer_invoke_rva':hex(timer_invoke-base) if timer_invoke else None,
            'timer_seconds':numeric(timer+8,'<i')}
    # Worker local [rbp+0xD0], where rbp = worker RSP+0x80.
    worker_sp = origin+(frames[2]['return_slot']+1)*8
    job = word(worker_sp+0x150)
    task.update({'worker_job':hex(job),'worker_running_188':numeric(job+0x188,'<B'),
                 'worker_context_180':numeric(job+0x180,'<Q')})
    tls = {'context_pointer_available':False}
    if 3 in streams:
        _, loc = streams[3]
        for i in range(struct.unpack_from('<I',data,loc)[0]):
            record = loc+4+i*48
            if struct.unpack_from('<I',data,record)[0] != meta['thread']: continue
            teb = struct.unpack_from('<Q',data,record+16)[0]
            index = numeric(base+0xb9141a0, '<I')
            vector = numeric(teb+0x58, '<Q')
            tls.update({'teb':hex(teb),'tls_index':index,'tls_vector_available':vector is not None})
            if index is None or vector is None or index >= 4096: break
            slot = numeric(vector+index*8, '<Q')
            context = numeric(slot+0x1f0, '<Q') if slot else None
            if not context: break
            tls.update({'context':hex(context),'context_pointer_available':True,
                        'state_388':numeric(context+0x388,'<I'),
                        'guard_count_4cc':numeric(context+0x4cc,'<i'),
                        'flags_4f8':numeric(context+0x4f8,'<B')})
            break
result = {'scope':'Fixed-stack candidate chain; manually verify frame prologues and indirect boundary',
          'frames':frames,'stop_reason':stop,'bounded_tls_context':tls,'bounded_task_fields':task}
(root/'evidence/crash-fixed-frame-chain.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
print(json.dumps(result,indent=2))
