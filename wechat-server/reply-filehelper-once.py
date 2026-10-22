"""Single authorized reply to the phone test observed at 1792220433.0202096.

This is a one-shot diagnostic, not an unrestricted sender or reply listener.
The durable claim is written before typing; never retry a claimed operation.
"""
import hashlib
import json
import os
import subprocess
import time
from pathlib import Path

os.environ['DISPLAY'] = ':1'
from Xlib import X, display
from PIL import Image

folder = Path('/config/attention-filehelper')
receipt = folder / 'reply-1792220433.json'
header_hash = 'db21ab7bb7acfac9f2bc1631d5ddb1c5a0541a85e98d471fed1deb33ba993dc7'
d = display.Display()
root = d.screen().root
window = d.create_resource_object('window', 25165850)

def run(*args):
    return subprocess.check_output(args, text=True, timeout=5)

def check_scope():
    geom = window.get_geometry()
    pos = root.translate_coords(window, 0, 0)
    pid = window.get_full_property(d.intern_atom('_NET_WM_PID'), X.AnyPropertyType).value[0]
    if int(pid) != 437 or (geom.width, geom.height, pos.x, pos.y) != (880, 640, 200, 80):
        raise RuntimeError('Observed WeChat process/window changed')
    raw = root.get_image(510, 118, 210, 36, X.ZPixmap, 0xffffffff)
    title = Image.frombytes('RGB', (210,36), raw.data, 'raw', 'BGRX')
    if hashlib.sha256(title.tobytes()).hexdigest() != header_hash:
        raise RuntimeError('Verified filehelper title no longer matches')

def save(data):
    temp = receipt.with_suffix('.tmp')
    with temp.open('w', encoding='utf-8') as out:
        json.dump(data, out, ensure_ascii=True)
        out.flush()
        os.fsync(out.fileno())
    temp.replace(receipt)

check_scope()
if run('xclip', '-selection', 'clipboard', '-o') != '测试':
    raise SystemExit('Copied incoming message is not the exact approved trigger')
data = {'operation': 'filehelper-test-1792220433', 'recipient': 'filehelper',
        'trigger': '测试', 'reply': '收到', 'status': 'claimed', 'claimed_at': time.time(),
        'send_attempted': False, 'delivery_verified': False}
with receipt.open('x', encoding='utf-8') as out:
    json.dump(data, out, ensure_ascii=True)
    out.flush()
    os.fsync(out.fileno())
try:
    run('xdotool', 'windowactivate', '--sync', str(window.id))
    run('xdotool', 'mousemove', '--window', str(window.id), '550', '550', 'click', '1')
    run('xdotool', 'key', '--clearmodifiers', 'ctrl+a')
    subprocess.run(['xclip', '-selection', 'clipboard'], input='收到', text=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=5)
    run('xdotool', 'key', '--clearmodifiers', 'ctrl+v')
    time.sleep(0.4)
    # Replacing the clipboard makes a failed copy distinguishable from stale reply text.
    subprocess.run(['xclip', '-selection', 'clipboard'], input='__attention_input_probe__', text=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=5)
    run('xdotool', 'key', '--clearmodifiers', 'ctrl+a', 'ctrl+c')
    time.sleep(0.2)
    if run('xclip', '-selection', 'clipboard', '-o') != '收到':
        raise RuntimeError('Reply input readback did not match')
    run('xdotool', 'key', '--clearmodifiers', 'Right')
    check_scope()
    data.update(status='send_attempting', send_attempted=True, attempt_time=time.time())
    save(data)
    run('xdotool', 'key', '--clearmodifiers', 'Return')
    data.update(status='awaiting_visual_delivery_verification', input_submitted_at=time.time())
    save(data)
    print(json.dumps(data, ensure_ascii=True))
except Exception as error:
    data.update(status='send_uncertain' if data['send_attempted'] else 'failed_before_send', error=str(error))
    save(data)
    raise
finally:
    d.close()
