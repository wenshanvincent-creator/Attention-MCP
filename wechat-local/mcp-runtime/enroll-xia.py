"""Persist the reviewed native-unique and owned-search identity; no send."""
import importlib.util,json
from pathlib import Path
root=Path('/config/attention-filehelper')
spec=importlib.util.spec_from_file_location('driver',root/'conversation-driver.py')
driver=importlib.util.module_from_spec(spec);spec.loader.exec_module(driver)
candidate=json.loads((root/'xia-enrollment-candidate.json').read_text())
d=driver.Conversation(candidate)
try:
    d.check_scope()
    menus=[]
    for w in d.root.query_tree().children:
        if w.get_wm_class()!=('wechat','wechat'):continue
        attr=w.get_attributes();geo=w.get_geometry()
        owner=w.get_full_property(d.connection.intern_atom('_NET_WM_PID'),driver.X.AnyPropertyType)
        if attr.map_state==driver.X.IsViewable and attr.override_redirect and owner and int(owner.value[0])==d.pid:
            menus.append(w)
    if len(menus)==1:d.key('Escape')
    elif menus:raise RuntimeError('Unexpected multiple menus; no enrollment')
    d.open_selected()  # Exercise original exact avatar/label and title guards.
    candidate['identity_verification']='native exact-name unique record plus owned unique search template and selected title; no profile-card ID assertion'
    registry=json.loads((root/'conversations.json').read_text())
    registry['xia-chengying']=candidate
    registry['phage']['native_contact_id']='wxid_cv0pmslmarm822'
    driver.bounded.save(root/'conversations.json',registry)
    print(json.dumps({'enrolled_id':'xia-chengying','name':'夏成英','unique_search_and_title_verified':True,'messages_sent':0},ensure_ascii=False))
finally:
    d.close()
    home=driver.Conversation(json.loads((root/'conversations.json').read_text())['filehelper'])
    try:home.open_selected()
    finally:home.close()
