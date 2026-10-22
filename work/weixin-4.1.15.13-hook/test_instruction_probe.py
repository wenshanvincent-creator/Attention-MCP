"""Regression smoke test in a disposable native process, never in WeChat."""
import argparse
import ctypes
import json
import queue
import subprocess
import sys
import threading

import frida

parser=argparse.ArgumentParser()
parser.add_argument('--child',action='store_true')
parser.add_argument('--mode',choices=['call','probe'],default='probe')
args=parser.parse_args()
if args.child:
    # A valid Windows x64 leaf with a poisoned stack local at our probe point.
    code=bytes.fromhex('48 83 ec 28 48 b8 aa aa aa aa aa aa aa aa 48 89 04 24 b8 07 00 00 00 48 83 c4 28 c3')
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    kernel.VirtualAlloc.restype=ctypes.c_void_p
    kernel.VirtualAlloc.argtypes=[ctypes.c_void_p,ctypes.c_size_t,ctypes.c_ulong,ctypes.c_ulong]
    address=kernel.VirtualAlloc(None,4096,0x3000,0x40)
    if not address:raise ctypes.WinError(ctypes.get_last_error())
    ctypes.memmove(address,code,len(code))
    ctypes.memmove(address+0x100,bytes.fromhex('b8 2a 00 00 00 c3'),6)
    fn=ctypes.WINFUNCTYPE(ctypes.c_uint64)(address)
    print(json.dumps({'pid':__import__('os').getpid(),'address':hex(address),'probe':hex(address+18),'helper':hex(address+0x100)}),flush=True)
    for line in sys.stdin:
        if line.strip()=='exit':break
        for _ in range(200):
            if fn()!=7:raise RuntimeError('Native return value corrupted')
        print('passed',flush=True)
    sys.exit(0)

child=subprocess.Popen([sys.executable,__file__,'--child'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
watchdog=threading.Timer(15,lambda:child.kill() if child.poll() is None else None)
watchdog.daemon=True
watchdog.start()
session=None
script=None
events=[]
phase='startup'
def read_line():
    result=queue.Queue()
    threading.Thread(target=lambda:result.put(child.stdout.readline()),daemon=True).start()
    try:return result.get(timeout=5).strip()
    except queue.Empty:raise TimeoutError('Disposable target did not return within 5 seconds')
try:
    metadata=json.loads(read_line())
    session=frida.attach(metadata['pid'])
    callback="{onEnter: hit}" if args.mode=='call' else 'hit'
    script=session.create_script(f"""
      let hits=0;
      const helper=new NativeFunction(ptr('{metadata['helper']}'),'uint64',[]);
      function hit() {{
        if (this.context.rsp.readU64().toString(16) !== 'aaaaaaaaaaaaaaaa') throw new Error('Stack local changed');
        if (helper().toNumber() !== 42) throw new Error('Native call inside probe failed');
        if (this.context.rsp.readU64().toString(16) !== 'aaaaaaaaaaaaaaaa') throw new Error('Native call changed stack local');
        hits++;
      }}
      const listener=Interceptor.attach(ptr('{metadata['probe']}'),{callback});
      rpc.exports={{status(){{return hits;}},shutdown(){{listener.detach();Interceptor.flush();}}}};
    """)
    script.on('message',lambda message,data:events.append(message))
    script.load()
    phase='instrumented_calls'
    child.stdin.write('run\n');child.stdin.flush()
    if read_line()!='passed':raise RuntimeError('Instrumented native run failed')
    hits=script.exports_sync.status()
    if hits!=200 or any(e.get('type')=='error' for e in events):raise RuntimeError(f'Probe failed: {hits}, {events}')
    script.exports_sync.shutdown()
    phase='unload_and_detach'
    script.unload();script=None
    session.detach();session=None
    phase='post_detach_calls'
    child.stdin.write('run\n');child.stdin.flush()
    if read_line()!='passed':raise RuntimeError('Post-detach native run failed')
    child.stdin.write('exit\n');child.stdin.flush()
    code=child.wait(timeout=5)
    if code:raise RuntimeError(f'Child exited {code}')
    result={'mode':args.mode,'instrumented_calls':hits,'native_calls_inside_probe':hits,'post_detach_calls':200,'exit_code':code,'passed':True}
    __import__('pathlib').Path(__file__).with_name('evidence').joinpath('instruction_probe_'+args.mode+'.json').write_text(json.dumps(result,indent=2))
    print(json.dumps(result))
except BaseException as error:
    # Only the disposable child is terminated on a failed regression check.
    failed_exit_code=child.poll()
    if failed_exit_code is None:child.kill();child.wait(timeout=5)
    script=None;session=None
    result={'mode':args.mode,'passed':False,'phase':phase,'child_exit_before_cleanup':failed_exit_code,'error':str(error)}
    __import__('pathlib').Path(__file__).with_name('evidence').joinpath('instruction_probe_'+args.mode+'.json').write_text(json.dumps(result,indent=2))
    print(json.dumps(result))
    sys.exit(1)
finally:
    watchdog.cancel()
    if script is not None:script.unload()
    if session is not None:session.detach()
    if child.poll() is None:
        child.stdin.write('exit\n');child.stdin.flush()
        child.wait(timeout=5)
