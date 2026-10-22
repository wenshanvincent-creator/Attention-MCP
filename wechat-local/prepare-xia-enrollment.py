"""Learn only the uniquely observed contact search identity; never draft or send."""
import base64
import hashlib
import importlib.util
import io
import json
import time
from pathlib import Path
from PIL import ImageDraw
root=Path('/config/attention-filehelper')
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module
driver=load('driver',root/'conversation-driver.py')
groups=load('groups',root/'group-reader.py')
home=driver.Conversation(json.loads((root/'conversations.json').read_text())['filehelper'])
try:
    home.open_selected()
    home.click(163,58);home.key('ctrl+a');home.set_clipboard('夏成英');home.key('ctrl+v')
    time.sleep(1)
    pane=home.capture((75,80,215,500))
    rows=groups.search_rows(pane)
    if len(rows)!=1:raise RuntimeError('Contact search ambiguous; no identity enrolled')
    a,b=rows[0];y=80+a-1
    template=home.capture((75,y,215,y+36))
    png=io.BytesIO();template.save(png,format='PNG')
    home.click(150,y+18)
    time.sleep(0.7)
    header=home.capture((310,38,740,74))
    candidate={'name':'夏成英','kind':'friend','native_contact_id':'wxid_1lq98ausobxb22',
               'title_rect':[310,38,430,36],'title_hash':hashlib.sha256(header.tobytes()).hexdigest(),
               'search_template_png':base64.b64encode(png.getvalue()).decode()}
    # Candidate only: the production registry is not changed before review.
    (root/'xia-enrollment-candidate.json').write_text(json.dumps(candidate,ensure_ascii=False))
    frame=home.capture((0,0,880,640))
    ImageDraw.Draw(frame).rectangle((302,80,878,500),fill='#e8e8e8')
    frame.save(root/'xia-selected-masked.png')
    print(json.dumps({'unique_search_result':True,'candidate_prepared':True,'messages_sent':0}))
finally:
    home.close()
