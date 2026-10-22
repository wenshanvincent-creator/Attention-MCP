import json,sys,socket,sqlite3,subprocess
from pathlib import Path
r={'sends':0,'restarts':0}
try:
 with socket.create_connection(('127.0.0.1',22),timeout=3) as s:
  s.settimeout(3);r['ssh_banner']=s.recv(128).decode().strip()
except Exception as e:r['ssh_error']=type(e).__name__
sys.path.insert(0,'/opt/wechat-server/native-data')
try:
 from native_reader import NativeReader
 n=NativeReader();g=n.list_groups()['groups'];p=n.read_messages('filehelper',limit=100)
 old=json.loads(Path('/opt/wechat-server/mcp-state/structured-data/p0-filehelper.json').read_text())
 matches=[m for m in p['messages'] if m['server_message_id']==str(old['server_id'])]
 c=sqlite3.connect('file:/opt/wechat-server/mcp-state/structured-data/consumer-progress.sqlite?mode=ro',uri=True)
 accounts={json.loads(x[0])[0] for x in c.execute('select scope from consumer')};c.close()
 r['native']={'identity':n.identity,'groups':len(g),'filehelper_rows':len(p['messages']),'receipt_matches':len(matches),'text_matches':len(matches)==1 and matches[0]['text']==old['text'],'account_matches_consumers':n.account_ref in accounts,'migrated_accounts':len(accounts),'ids_present':all(m['message_id'] for m in p['messages'])}
except Exception as e:r['native_error']={'type':type(e).__name__,'message':str(e) if type(e) in (ValueError,RuntimeError) else 'probe failed'}
print(json.dumps(r))
