"""Read-only contact schema and exact-name lookup; no message bodies or inputs."""
import json
import sys
sys.path.insert(0,'/opt/wechat-server/native-data')
from native_reader import NativeReader
r=NativeReader()
c,snapshot=r._open(r._database('contact.db'))
try:
    columns=[row['name'] for row in c.execute('PRAGMA table_info(contact)')]
    selected=[name for name in columns if name in {'username','nick_name','remark','alias','delete_flag','is_in_chat_room','local_type','type','verify_flag','contact_type','is_friend','flag'}]
    rows=[dict(row) for row in c.execute('SELECT '+','.join(selected)+' FROM contact WHERE nick_name IN (?,?) OR remark IN (?,?)',('夏成英','phage','夏成英','phage'))]
    print(json.dumps({'columns':columns,'exact_matches':rows,'wechat_read_state_modified':False},ensure_ascii=False))
finally:
    c.close()
