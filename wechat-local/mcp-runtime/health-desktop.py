"""Read-only readiness check; no clipboard, mouse, keyboard, or chat text reads."""
import hashlib
import json
import os
from pathlib import Path
os.environ['DISPLAY'] = ':1'
from Xlib import X, display, error
from PIL import Image

connection = None
try:
    identity = json.loads(Path('/config/attention-filehelper/verified-desktop.json').read_text())
    os.kill(identity['wechat_pid'],0)
    connection = display.Display()
    root = connection.screen().root
    window = connection.create_resource_object('window',identity['window_id'])
    pid = window.get_full_property(connection.intern_atom('_NET_WM_PID'),X.AnyPropertyType)
    geo = window.get_geometry()
    pos = root.translate_coords(window,0,0)
    if not pid or int(pid.value[0]) != identity['wechat_pid'] or window.get_wm_class() != ('wechat','wechat'):
        raise RuntimeError('Verified WeChat process changed; verify login and window again')
    if [pos.x,pos.y,geo.width,geo.height] != identity['geometry']:
        raise RuntimeError('Verified window geometry changed')
    raw = root.get_image(510,118,210,36,X.ZPixmap,0xffffffff)
    title = Image.frombytes('RGB',(210,36),raw.data,'raw','BGRX')
    if hashlib.sha256(title.tobytes()).hexdigest() != identity['header_hash']:
        raise RuntimeError('Verified filehelper view unavailable; login or selected conversation may have changed')
    print(json.dumps({'ready':True,'wechatPid':identity['wechat_pid'],'windowId':identity['window_id'],
                      'clientVersion':identity['client_version'],'scope':'filehelper_only'}))
except error.BadWindow:
    print(json.dumps({'ready':False,'reason':'Verified chat window no longer exists; check nativeAccount and login status, then rebind the current owned window','state':'window_binding_expired'}))
except Exception as error:
    print(json.dumps({'ready':False,'reason':str(error)}))
finally:
    if connection is not None:
        connection.close()
