"""Locate the real local main window, then reuse enrolled search/title guards.

No message is drafted or sent. The old verified identity is not used for a new
process; the unchanged identity verifier is run separately after this succeeds.
"""
import importlib.util
import json
import os
import subprocess
from pathlib import Path
from Xlib import X, display

os.environ['DISPLAY']=':1'
root_path=Path('/config/attention-filehelper')
spec=importlib.util.spec_from_file_location('conversation_driver',root_path/'conversation-driver.py')
driver=importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
pid=int(subprocess.check_output(['pgrep','-xo','wechat'],text=True).strip())
connection=display.Display()
try:
    root=connection.screen().root
    windows=subprocess.check_output(['xdotool','search','--onlyvisible','--class','^wechat$'],text=True).splitlines()
    candidates=[]
    for value in windows:
        window=connection.create_resource_object('window',int(value))
        owner=window.get_full_property(connection.intern_atom('_NET_WM_PID'),X.AnyPropertyType)
        name=window.get_full_property(connection.intern_atom('_NET_WM_NAME'),X.AnyPropertyType)
        if owner and int(owner.value[0])==pid and name and name.value.decode()=='微信' and window.get_wm_class()==('wechat','wechat'):
            candidates.append(window)
    if len(candidates)!=1:
        raise RuntimeError('Expected one owned WeChat main window; nothing selected')
    window=candidates[0]
    subprocess.run(['xdotool','windowmove','--sync',str(window.id),'200','80'],check=True,timeout=5)
    subprocess.run(['xdotool','windowsize','--sync',str(window.id),'880','640'],check=True,timeout=5)

    class BootstrapConversation(driver.Conversation):
        def __init__(self,selected):
            self.selected=selected
            self.pid=pid
            self.connection=connection
            self.root=root
            self.window=window
            self.check_window()

    selected=json.loads((root_path/'conversations.json').read_text())['filehelper']
    candidate=BootstrapConversation(selected)
    candidate.open_selected()  # Original unique-result template and title hash.
    print(json.dumps({'filehelper_enrolled_title_verified':True,'wechat_pid':pid,
                      'window_id':window.id,'messages_sent':0}))
finally:
    connection.close()
