"""Bounded, read-only X11 observation of the visually verified filehelper pane.

No keyboard/mouse input and no OCR. Stop if the title, window, or process changes.
This records image changes and candidate bubble bounds, not received message text.
"""
import argparse
import hashlib
import json
import os
import time
from pathlib import Path

os.environ['DISPLAY'] = ':1'
from Xlib import X, display
from PIL import Image

parser = argparse.ArgumentParser()
parser.add_argument('--seconds', type=int, default=900)
args = parser.parse_args()
if not 1 <= args.seconds <= 900:
    raise SystemExit('Read-only trial is limited to 900 seconds')
folder = Path('/config/attention-filehelper')
folder.mkdir(mode=0o700, exist_ok=True)
log = (folder / 'read-probe.jsonl').open('a', encoding='utf-8', buffering=1)
def emit(event, **fields):
    log.write(json.dumps({'time': time.time(), 'event': event, **fields}) + '\n')

d = display.Display()
root = d.screen().root
window = d.create_resource_object('window', 25165850)
geom = window.get_geometry()
# translate_coords is relative to the destination; obtain root coordinates explicitly.
position = root.translate_coords(window, 0, 0)
wx, wy = position.x, position.y
pid = window.get_full_property(d.intern_atom('_NET_WM_PID'), X.AnyPropertyType).value[0]
window_name = window.get_full_property(d.intern_atom('_NET_WM_NAME'), X.AnyPropertyType).value.decode('utf-8')
if window.get_wm_class() != ('wechat', 'wechat') or window_name != '微信':
    raise SystemExit('WeChat main window identity changed')
if (geom.width, geom.height) != (880, 640) or (wx, wy) != (200, 80):
    raise SystemExit(f'Expected observed geometry, got {wx},{wy},{geom.width},{geom.height}')

def capture(rect):
    x0, y0, x1, y1 = rect
    raw = root.get_image(wx+x0, wy+y0, x1-x0, y1-y0, X.ZPixmap, 0xffffffff)
    return Image.frombytes('RGB', (x1-x0, y1-y0), raw.data, 'raw', 'BGRX')

title_rect = (310, 38, 520, 74)
pane_rect = (310, 85, 810, 490)
header = capture(title_rect)
header_hash = hashlib.sha256(header.tobytes()).hexdigest()
header.save(folder / 'verified-filehelper-title.png')
emit('started', pid=int(pid), window_id=window.id, seconds=args.seconds, title_hash=header_hash,
     scope='filehelper_only', sending_enabled=False, geometry=[wx, wy, geom.width, geom.height])
started = time.monotonic()
previous = None
heartbeat = started
try:
    while time.monotonic()-started < args.seconds:
        if (folder / 'stop-read-probe').exists():
            emit('stopped_by_command')
            break
        now_geom = window.get_geometry()
        now_pos = root.translate_coords(window, 0, 0)
        if (now_geom.width, now_geom.height, now_pos.x, now_pos.y) != (880, 640, wx, wy):
            raise RuntimeError('Window geometry changed; scope cannot be verified')
        if hashlib.sha256(capture(title_rect).tobytes()).hexdigest() != header_hash:
            raise RuntimeError('Filehelper title changed or became obscured; stopped')
        pane = capture(pane_rect)
        digest = hashlib.sha256(pane.tobytes()).hexdigest()
        if digest != previous:
            pixels = pane.load()
            bands = []
            current = None
            for y in range(pane.height):
                xs = [x for x in range(pane.width) if
                      (lambda c: 65 < c[0] < 200 and c[1] > 180 and c[2] < 180 and c[1]-c[0] > 30)(pixels[x,y])]
                if len(xs) >= 20:
                    if current is None:
                        current = [min(xs), y, max(xs)+1, y+1]
                    else:
                        current = [min(current[0],min(xs)), current[1], max(current[2],max(xs)+1), y+1]
                elif current is not None:
                    if current[3]-current[1] >= 16:
                        bands.append(current)
                    current = None
            if current is not None and current[3]-current[1] >= 16:
                bands.append(current)
            emit('pane_changed', pane_hash=digest, candidate_green_bounds=bands[-3:])
            previous = digest
        if time.monotonic()-heartbeat >= 30:
            emit('heartbeat', sending_enabled=False)
            heartbeat = time.monotonic()
        time.sleep(1)
    else:
        emit('expired')
except Exception as error:
    emit('error', error=str(error))
    raise
finally:
    emit('cleanup_complete', sending_enabled=False)
    d.close()
    log.close()
