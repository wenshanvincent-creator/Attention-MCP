"""Extract crash metadata, bounded code bytes and stack addresses, never strings."""
import json
import mmap
from pathlib import Path
import struct
import sys

out=Path(__file__).resolve().parent/'evidence'
for name in sys.argv[1:]:
    path=Path(name)
    with path.open('rb') as file,mmap.mmap(file.fileno(),0,access=mmap.ACCESS_READ) as d:
        assert d[:4]==b'MDMP'
        count,directory=struct.unpack_from('<II',d,8)
        streams={}
        for i in range(count):
            kind,size,rva=struct.unpack_from('<III',d,directory+i*12)
            streams[kind]=(rva,size)
        modules=[]
        rva,_=streams[4]
        for i in range(struct.unpack_from('<I',d,rva)[0]):
            p=rva+4+i*108
            base,size=struct.unpack_from('<QI',d,p)
            nrva=struct.unpack_from('<I',d,p+20)[0]
            length=struct.unpack_from('<I',d,nrva)[0]
            name=d[nrva+4:nrva+4+length].decode('utf-16-le')
            modules.append((base,base+size,Path(name).name))
        def address(a):
            item=next((x for x in modules if x[0]<=a<x[1]),None)
            return {'address':hex(a),'module':item[2] if item else None,'rva':hex(a-item[0]) if item else None}
        ranges=[]
        if 5 in streams:
            rva,_=streams[5]
            for i in range(struct.unpack_from('<I',d,rva)[0]):
                start,size,loc=struct.unpack_from('<QII',d,rva+4+i*16)
                ranges.append((start,start+size,loc))
        if 9 in streams:
            rva,_=streams[9];n,loc=struct.unpack_from('<QQ',d,rva)
            for i in range(n):
                start,size=struct.unpack_from('<QQ',d,rva+16+i*16)
                ranges.append((start,start+size,loc));loc+=size
        def read(a,size):
            region=next((x for x in ranges if x[0]<=a and a+size<=x[1]),None)
            return bytes(d[region[2]+a-region[0]:region[2]+a-region[0]+size]) if region else None
        er,_=streams[6]
        tid=struct.unpack_from('<I',d,er)[0]
        code,flags,record,ip,n=struct.unpack_from('<IIQQI',d,er+8)
        parameters=list(struct.unpack_from('<15Q',d,er+40))[:n]
        context_size,context_rva=struct.unpack_from('<II',d,er+160)
        registers={name:struct.unpack_from('<Q',d,context_rva+off)[0] for name,off in [('rax',120),('rcx',128),('rdx',136),('rbx',144),('rsp',152),('rbp',160),('rsi',168),('rdi',176),('r8',184),('r9',192),('r10',200),('r11',208),('r12',216),('r13',224),('r14',232),('r15',240),('rip',248)]}
        stack=[]
        for i in range(128):
            raw=read(registers['rsp']+i*8,8)
            if raw is None:break
            value=struct.unpack('<Q',raw)[0]
            item=address(value)
            if item['module'] or abs(value-ip)<0x10000:
                stack.append({'slot':i,**item})
        code_bytes=read(ip-16,80)
        if code_bytes:(out/(path.stem+'.fault-code.bin')).write_bytes(code_bytes)
        bounded_stack=[]
        for i in range(16):
            raw=read(registers['rsp']+i*8,8)
            if raw is not None:bounded_stack.append(hex(struct.unpack('<Q',raw)[0]))
        wx=next(x for x in modules if x[2]=='Weixin.dll')
        for label,a,size in [('send-entry',wx[0]+0x178f100,48),('task-boundary',wx[0]+0xd8244a,48),('fault-page',ip&~0xfff,0x300)]:
            raw=read(a,size)
            if raw is not None:(out/(path.stem+'.'+label+'.bin')).write_bytes(raw)
        result={'dump':path.name,'thread':tid,'exception_code':hex(code),'exception':address(ip),'parameters':[hex(x) for x in parameters],
                'registers':{k:address(v) for k,v in registers.items()},'stack_candidates':stack,
                'stack_top_words':bounded_stack,'fault_code_available':code_bytes is not None,'modules':[{'name':n,'base':hex(a),'end':hex(b)} for a,b,n in modules if 'weixin' in n.lower() or 'frida' in n.lower()]}
        # Verified constructor 0x39D2F0 initializes this exception vtable and
        # stores the numeric task status at +0x18. Never inspect what() strings.
        if code == 0xe06d7363 and len(parameters) == 4 and parameters[3] == wx[0]:
            exception_vtable = read(parameters[1], 8)
            numeric_status = read(parameters[1] + 0x18, 8)
            if exception_vtable is not None and numeric_status is not None and struct.unpack('<Q',exception_vtable)[0] == wx[0] + 0x8e02638:
                result['verified_native_task_exception'] = {'vtable_rva':'0x8e02638',
                    'constructor_rva':'0x39d2f0', 'status':struct.unpack('<q',numeric_status)[0]}
        # This exact Frida 17.23.3 fault instruction indexes GArray in r14.
        # Export only its data address and element count, never array contents.
        if result['exception']['module'] == 'frida-agent.dll' and result['exception']['rva'] == '0x9cca6':
            array_header = read(registers['r14'], 12)
            if array_header is not None:
                array_data, array_length = struct.unpack('<QI', array_header)
                result['frida_invocation_array'] = {'data_address':hex(array_data), 'length':array_length,
                    'index_u32':registers['rsi'] & 0xffffffff, 'entry_stride':0x9e0}
        if 16 in streams:
            rva,_=streams[16];header,entry,n=struct.unpack_from('<IIQ',d,rva)
            for i in range(n):
                p=rva+header+i*entry
                base,allocation_base,allocation_protect,alignment,size,state,protect,kind=struct.unpack_from('<QQIIQIII',d,p)
                if base<=ip<base+size:
                    result['fault_region']={'base':hex(base),'allocation_base':hex(allocation_base),'size':size,'state':hex(state),'protect':hex(protect),'type':hex(kind)}
                    break
        (out/(path.stem+'.metadata.json')).write_text(json.dumps(result,indent=2),encoding='utf-8')
        print(json.dumps(result,indent=2))
