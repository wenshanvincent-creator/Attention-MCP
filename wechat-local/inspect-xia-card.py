"""Open contact header info, masking the chat transcript in diagnostic output."""
import importlib.util,json,time
from pathlib import Path
from PIL import ImageDraw
root=Path('/config/attention-filehelper')
spec=importlib.util.spec_from_file_location('driver',root/'conversation-driver.py')
driver=importlib.util.module_from_spec(spec);spec.loader.exec_module(driver)
d=driver.Conversation(json.loads((root/'xia-enrollment-candidate.json').read_text()))
try:
    d.check_scope();d.click(160,110,3);time.sleep(0.7)
    frame=d.capture((0,0,880,640));ImageDraw.Draw(frame).rectangle((302,80,878,500),fill='#e8e8e8')
    popups=[]
    for w in d.root.query_tree().children:
        if w.get_wm_class()!=('wechat','wechat') or w.id==d.window.id:continue
        owner=w.get_full_property(d.connection.intern_atom('_NET_WM_PID'),driver.X.AnyPropertyType)
        if not owner or int(owner.value[0])!=d.pid or w.get_attributes().map_state!=driver.X.IsViewable:continue
        geo=w.get_geometry();pos=d.root.translate_coords(w,0,0)
        popups.append({'window_id':w.id,'width':geo.width,'height':geo.height})
        raw=w.get_image(0,0,geo.width,geo.height,driver.X.ZPixmap,0xffffffff)
        card=driver.Image.frombytes('RGB',(geo.width,geo.height),raw.data,'raw','BGRX')
        card.save(root/'xia-owned-card.png')
    frame.save(root/'xia-header-masked.png')
    print(json.dumps({'popups':popups,'messages_sent':0}))
finally:d.close()
