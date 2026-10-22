"""Read back the already authorized/sent B bubble; no draft or send."""
import importlib.util
import json
from pathlib import Path
root=Path('/config/attention-filehelper')
spec=importlib.util.spec_from_file_location('driver',root/'conversation-driver.py')
driver=importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
desktop=driver.Conversation(json.loads((root/'conversations.json').read_text())['filehelper'])
try:
    desktop.open_selected()
    bubble=desktop.latest_bubble()
    if not bubble:
        raise RuntimeError('No outgoing bubble observed')
    value=desktop.copy_bubble(bubble)
    if value!='本地定时测试1018-B':
        raise RuntimeError('Latest outgoing text differs; no receipt changed')
    print(json.dumps({'existing_bubble_copy_verified':True,'messages_sent':0,'menu_timeout_seconds':3}))
finally:
    desktop.close()
