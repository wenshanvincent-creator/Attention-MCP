"""Bind a new WeChat process only to the previously verified filehelper title image."""
import hashlib
import json
import os
import subprocess
import time
from pathlib import Path
os.environ['DISPLAY'] = ':1'
from Xlib import X, display
from PIL import Image

expected = 'db21ab7bb7acfac9f2bc1631d5ddb1c5a0541a85e98d471fed1deb33ba993dc7'
pid = int(subprocess.check_output(['pgrep','-xo','wechat'],text=True).strip())
d = display.Display()
root = d.screen().root
ids = subprocess.check_output(['xdotool','search','--onlyvisible','--class','^wechat$'],text=True).splitlines()
candidates = []
for value in ids:
    w = d.create_resource_object('window',int(value))
    name = w.get_full_property(d.intern_atom('_NET_WM_NAME'),X.AnyPropertyType)
    owner = w.get_full_property(d.intern_atom('_NET_WM_PID'),X.AnyPropertyType)
    geo = w.get_geometry()
    pos = root.translate_coords(w,0,0)
    if name and name.value.decode('utf-8') == '微信' and owner and int(owner.value[0]) == pid and (geo.width,geo.height,pos.x,pos.y) == (880,640,200,80):
        candidates.append(w)
if len(candidates) != 1:
    raise SystemExit('No unique expected WeChat main window')
raw = root.get_image(510,118,210,36,X.ZPixmap,0xffffffff)
header = Image.frombytes('RGB',(210,36),raw.data,'raw','BGRX')
actual = hashlib.sha256(header.tobytes()).hexdigest()
if actual != expected:
    raise SystemExit('Previously verified filehelper title image does not match; no identity written')
record = {'wechat_pid':pid,'window_id':candidates[0].id,'header_hash':actual,
          'geometry':[200,80,880,640],'verified_at':time.time(),'client_version':'4.1.13.26'}
p = Path('/config/attention-filehelper/verified-desktop.json')
temp = p.with_suffix('.tmp')
with temp.open('w',encoding='utf-8') as out:
    json.dump(record,out)
    out.flush()
    os.fsync(out.fileno())
temp.chmod(0o600)
temp.replace(p)
print(json.dumps(record))
d.close()
