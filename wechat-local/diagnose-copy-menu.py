"""Inspect the outgoing context menu only; no draft or send actions."""
import importlib.util
import json
import time
from pathlib import Path
from Xlib import X

root=Path('/config/attention-filehelper')
spec=importlib.util.spec_from_file_location('driver',root/'conversation-driver.py')
driver=importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
desktop=driver.Conversation(json.loads((root/'conversations.json').read_text())['filehelper'])
try:
    desktop.open_selected()
    bubble=desktop.latest_bubble()
    if not bubble:
        raise RuntimeError('No outgoing bubble; no menu opened')
    x,y,x1,y1=bubble['bounds']
    desktop.click(driver.bounded.PANE[0]+(x+x1)//2,driver.bounded.PANE[1]+(y+y1)//2,3)
    time.sleep(0.5)
    menus=[]
    for window in desktop.root.query_tree().children:
        if window.get_wm_class()!=('wechat','wechat'):
            continue
        attr=window.get_attributes()
        if attr.map_state!=X.IsViewable or not attr.override_redirect:
            continue
        geo=window.get_geometry()
        pid=window.get_full_property(desktop.connection.intern_atom('_NET_WM_PID'),X.AnyPropertyType)
        menus.append({'width':geo.width,'height':geo.height,'pid':int(pid.value[0]) if pid else None})
    desktop.capture((0,0,880,640)).save(root/'local-copy-menu.png')
    print(json.dumps({'menus':menus,'messages_sent':0}))
    # There is an observed menu; close it without invoking any row.
    if menus:
        desktop.key('Escape')
finally:
    desktop.close()
