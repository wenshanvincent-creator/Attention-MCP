"""Find the named contact on the owned desktop; no composer interaction."""
import importlib.util
import json
import time
from pathlib import Path
root=Path('/config/attention-filehelper')
spec=importlib.util.spec_from_file_location('driver',root/'conversation-driver.py')
driver=importlib.util.module_from_spec(spec);spec.loader.exec_module(driver)
home=driver.Conversation(json.loads((root/'conversations.json').read_text())['filehelper'])
try:
    home.open_selected()
    home.click(163,58);home.key('ctrl+a');home.set_clipboard('夏成英');home.key('ctrl+v')
    time.sleep(1)
    home.capture((0,0,880,640)).save(root/'xia-search.png')
    print(json.dumps({'search_ready':True,'messages_sent':0}))
finally:
    home.close()
