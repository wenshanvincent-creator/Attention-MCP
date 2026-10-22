"""Disposable Windows fiber regression. Never attaches to WeChat."""
import argparse
import ctypes
import json
from pathlib import Path
import queue
import struct
import subprocess
import sys
import threading

import frida

parser = argparse.ArgumentParser()
parser.add_argument('--child', action='store_true')
args = parser.parse_args()
if args.child:
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    for name, restype, argtypes in [
        ('VirtualAlloc', ctypes.c_void_p, [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_ulong, ctypes.c_ulong]),
        ('ConvertThreadToFiber', ctypes.c_void_p, [ctypes.c_void_p]),
        ('CreateFiber', ctypes.c_void_p, [ctypes.c_size_t, ctypes.c_void_p, ctypes.c_void_p]),
        ('DeleteFiber', None, [ctypes.c_void_p]),
        ('ConvertFiberToThread', ctypes.c_int, []),
    ]:
        fn = getattr(kernel, name)
        fn.restype, fn.argtypes = restype, argtypes
    address = kernel.VirtualAlloc(None, 4096, 0x3000, 0x40)
    main_fiber = kernel.ConvertThreadToFiber(None)
    if not address or not main_fiber:
        raise ctypes.WinError(ctypes.get_last_error())
    switch = ctypes.cast(kernel.SwitchToFiber, ctypes.c_void_p).value
    def switch_call(fiber):
        return b'\x48\x83\xec\x28\x48\xb9' + struct.pack('<Q', fiber) + b'\x48\xb8' + struct.pack('<Q', switch) + b'\xff\xd0'
    # Both fibers yield back to the original thread, then repeat when resumed.
    fiber_entry = switch_call(main_fiber) + b'\xeb\xe8'
    ctypes.memmove(address + 0x200, fiber_entry, len(fiber_entry))
    fibers = [kernel.CreateFiber(0, address + 0x200, None) for _ in range(2)]
    if not all(fibers):
        raise ctypes.WinError(ctypes.get_last_error())
    for offset, fiber, result in [(0, fibers[0], 7), (0x100, fibers[1], 42)]:
        code = switch_call(fiber) + b'\xb8' + struct.pack('<I', result) + b'\x48\x83\xc4\x28\xc3'
        ctypes.memmove(address + offset, code, len(code))
    fn = ctypes.WINFUNCTYPE(ctypes.c_uint64)(address)
    print(json.dumps({'pid':__import__('os').getpid(), 'probe':hex(address+26), 'helper':hex(address+0x100)}), flush=True)
    for line in sys.stdin:
        if line.strip() == 'exit':
            break
        for _ in range(200):
            if fn() != 7:
                raise RuntimeError('Outer fiber-switch return corrupted')
        print('passed', flush=True)
    for fiber in fibers:
        kernel.DeleteFiber(fiber)
    if not kernel.ConvertFiberToThread():
        raise ctypes.WinError(ctypes.get_last_error())
    sys.exit(0)

child = subprocess.Popen([sys.executable, __file__, '--child'], stdin=subprocess.PIPE,
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
watchdog = threading.Timer(20, lambda: child.kill() if child.poll() is None else None)
watchdog.daemon = True
watchdog.start()
session = script = None
events = []
phase = 'startup'
def line():
    output = queue.Queue()
    threading.Thread(target=lambda: output.put(child.stdout.readline()), daemon=True).start()
    try:
        return output.get(timeout=6).strip()
    except queue.Empty:
        raise TimeoutError('Disposable native fiber target did not respond')
try:
    metadata = json.loads(line())
    session = frida.attach(metadata['pid'])
    script = session.create_script("""
      let hits=0;
      const helper=new NativeFunction(ptr(HELPER), 'uint64', []);
      Interceptor.attach(ptr(PROBE), function () {
        if(helper().toNumber() !== 42) throw new Error('Nested fiber return corrupted');
        hits++;
      });
      rpc.exports={status(){return hits;},shutdown(){Interceptor.detachAll();Interceptor.flush();}};
    """.replace('HELPER', json.dumps(metadata['helper'])).replace('PROBE', json.dumps(metadata['probe'])))
    script.on('message', lambda message, data: events.append(message))
    script.load()
    phase = 'instrumented_native_fiber_calls'
    child.stdin.write('run\n'); child.stdin.flush()
    if line() != 'passed':
        raise RuntimeError('Instrumented fiber calls failed')
    hits = script.exports_sync.status()
    if hits != 200 or any(event.get('type') == 'error' for event in events):
        raise RuntimeError(f'Hook callbacks failed: {hits}, {events}')
    script.exports_sync.shutdown()
    phase = 'detach'
    script.unload(); script = None
    session.detach(); session = None
    phase = 'post_detach_native_fiber_calls'
    child.stdin.write('run\n'); child.stdin.flush()
    if line() != 'passed':
        raise RuntimeError('Post-detach native fiber calls failed')
    child.stdin.write('exit\n'); child.stdin.flush()
    exit_code = child.wait(timeout=5)
    if exit_code:
        raise RuntimeError(f'Child exited {exit_code}')
    result = {'passed':True, 'instrumented_outer_fiber_calls':200,
        'nested_native_fiber_calls_from_probe':hits, 'post_detach_fiber_calls':200,
        'limitations':'Windows fibers only; does not model WeChat custom scheduler, TLS or yielded operation semantics'}
except Exception as error:
    result = {'passed':False, 'phase':phase, 'error':str(error), 'child_exit_code':child.poll()}
    # Kill only this disposable fixture, never a real target or its Hook host.
    if child.poll() is None:
        child.kill(); child.wait(timeout=5)
    script = session = None
finally:
    watchdog.cancel()
    if child.poll() is None:
        child.kill(); child.wait(timeout=5)
out = Path(__file__).with_name('evidence') / 'fiber-probe-regression.json'
out.write_text(json.dumps(result, indent=2), encoding='utf-8')
print(json.dumps(result))
sys.exit(0 if result['passed'] else 1)
