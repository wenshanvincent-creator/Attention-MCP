"""Inspect window metadata for the copy menu of the verified latest reply."""
import hashlib
import json
import os
import subprocess
import time
os.environ['DISPLAY'] = ':1'
from Xlib import X, display
from PIL import Image
d = display.Display()
root = d.screen().root
raw = root.get_image(510,118,210,36,X.ZPixmap,0xffffffff)
header = Image.frombytes('RGB',(210,36),raw.data,'raw','BGRX')
if hashlib.sha256(header.tobytes()).hexdigest() != 'db21ab7bb7acfac9f2bc1631d5ddb1c5a0541a85e98d471fed1deb33ba993dc7':
    raise SystemExit('Filehelper scope changed')
subprocess.run(['xdotool','mousemove','--window','25165850','782','468','click','3'],check=True)
time.sleep(0.3)
items = []
for w in root.query_tree().children:
    if w.get_wm_class() != ('wechat','wechat'):
        continue
    attr = w.get_attributes()
    if attr.map_state != X.IsViewable:
        continue
    geo = w.get_geometry()
    pos = root.translate_coords(w,0,0)
    prop = w.get_full_property(d.intern_atom('_NET_WM_PID'),X.AnyPropertyType)
    items.append({'id':w.id,'override_redirect':bool(attr.override_redirect),
                  'geometry':[pos.x,pos.y,geo.width,geo.height],
                  'pid':int(prop.value[0]) if prop else None})
print(json.dumps(items))
d.close()
