"""Owner-authorized local Frida probe; detach restores temporary instrumentation."""
import argparse
import hashlib
import json
import msvcrt
import threading
import time
import mmap
import sys
from pathlib import Path

import frida
import win32gui
import win32process

# Windows process environments can inherit a legacy console encoding. Record
# Chinese evidence as UTF-8 regardless of the parent terminal's code page.
sys.stdout.reconfigure(encoding='utf-8')

ROOT = Path(__file__).resolve().parent
TARGET = Path(r"C:\Program Files\Tencent\Weixin\4.1.15.13\Weixin.dll")
EXPECTED = "10f8e995453e2da46d4f2b5080cd6da1f13cc5147746adc119ceae38cb039de5"

parser = argparse.ArgumentParser()
parser.add_argument("--agent", default="module_probe.js")
parser.add_argument("--seconds", type=int, default=3)
parser.add_argument("--control-file", type=Path)
args = parser.parse_args()
lock = (ROOT / 'runtime.lock').open('a+b')
lock.seek(0, 2)
if lock.tell() == 0:
    lock.write(b'0'); lock.flush()
lock.seek(0)
try:
    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
except OSError:
    lock.close()
    raise RuntimeError('Another probe is already running; stop it gracefully first')
with TARGET.open("rb") as file:
    if hashlib.file_digest(file, "sha256").hexdigest() != EXPECTED:
        raise RuntimeError("Weixin.dll changed; offsets require fresh verification")
hwnd = win32gui.FindWindow("Qt51514QWindowIcon", "微信")
if not hwnd or not win32gui.IsWindowVisible(hwnd):
    raise RuntimeError("The visible WeChat main window was not found")
pid = win32process.GetWindowThreadProcessId(hwnd)[1]
log = ROOT / "evidence" / (Path(args.agent).stem + ".jsonl")
stopping = threading.Event()
detached = threading.Event()
script_failed = threading.Event()
def report(message, data=None):
    payload = message.get('payload', {}) if isinstance(message, dict) else {}
    failure_stages = {'native_queue_test_failed', 'filehelper_decode_error',
                      'reply_cgi_observation_error', 'sender_observation_error'}
    if isinstance(message, dict) and (message.get('type') == 'error' or
                                     payload.get('stage') in failure_stages):
        script_failed.set()
        stopping.set()
    line = json.dumps({"time":time.time(), "event":message}, ensure_ascii=False)
    with log.open("a", encoding="utf-8") as file:
        file.write(line + "\n")
    print(line, flush=True)

report({"stage":"attaching", "pid":pid})
session = frida.attach(pid)
def on_detached(reason, crash):
    detached.set()
    stopping.set()
    report({"stage":"detached", "reason":reason})
session.on("detached", on_detached)
source = (ROOT / args.agent).read_text(encoding="utf-8")
if args.agent == 'filehelper_probe.js':
    identity = json.loads((ROOT/'evidence/static-probe.json').read_text(encoding='utf-8'))
    expected = []
    with TARGET.open('rb') as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as data:
        for rva in [0x1070b40, 0x39f28c0, 0x178f100, 0xf910, 0x3b4de0, 0x19d1090, 0x19d11e0]:
            section = next(s for s in identity['sections'] if s['rva'] <= rva < s['rva']+s['raw_size'])
            offset = section['raw']+rva-section['rva']
            expected.append({'rva':rva, 'bytes':list(data[offset:offset+16])})
    preflight = """{
      const module = Process.getModuleByName('Weixin.dll');
      for (const entry of EXPECTED_HOOK_BYTES) {
        const actual = new Uint8Array(module.base.add(entry.rva).readByteArray(entry.bytes.length));
        if (entry.bytes.some((b,i) => b !== actual[i])) throw new Error('Hook site already modified: 0x'+entry.rva.toString(16));
      }
      if (Process.enumerateModules().filter(m => /frida-agent/i.test(m.name)).length > 1) throw new Error('Multiple Frida agents detected; restart WeChat before testing');
    }
    """.replace('EXPECTED_HOOK_BYTES', json.dumps(expected))
    source = preflight + (ROOT/'native_queue_sender.js').read_text(encoding='utf-8') + source
script = session.create_script(source)
script.on("message", report)
try:
    script.load()
    end = time.monotonic() + args.seconds
    while time.monotonic() < end and not stopping.is_set():
        if args.control_file and args.control_file.exists():
            command = args.control_file.read_text(encoding="utf-8").strip()
            args.control_file.unlink()
            if command == 'stop':
                report({'stage':'graceful_stop_requested'})
                break
            if command == 'diagnose_last_test':
                active_pid = None
                verified_test = None
                for line in log.read_text(encoding='utf-8').splitlines():
                    record = json.loads(line)
                    event = record['event']
                    if event.get('stage') == 'attaching':
                        active_pid = event['pid']
                    payload = event.get('payload', {})
                    if (active_pid == pid and payload.get('stage') == 'filehelper_test_received'
                            and payload.get('conversation') == 'filehelper' and payload.get('text') == '测试'
                            and time.time() - record['time'] < 600):
                        verified_test = (payload['id'], int(record['time'] * 1000))
                if verified_test is None:
                    report({'stage':'control_error', 'error':'No recent verified filehelper test in this process'})
                else:
                    report({'stage':'control_result', 'command':command,
                            'result':script.exports_sync.diagnose_last_test(*verified_test)})
                continue
            if command not in {"status", "send_received_once", "arm_auto_reply_once", "arm_auto_reply_batch"}:
                report({"stage":"control_error", "error":"Unsupported command"})
            else:
                try:
                    report({"stage":"control_result", "command":command,
                            "result":getattr(script.exports_sync, command)()})
                except Exception as error:
                    report({"stage":"control_error", "command":command, "error":str(error)})
        stopping.wait(0.25)
except KeyboardInterrupt:
    report({'stage':'keyboard_stop_requested'})
finally:
    if not detached.is_set():
        exports = dir(script.exports_sync)
        if 'shutdown' in exports:
            report({'stage':'agent_shutdown', 'result':script.exports_sync.shutdown()})
        script.unload()
        session.detach()
        report({'stage':'cleanup_complete'})
    lock.close()
if script_failed.is_set():
    raise SystemExit(1)
