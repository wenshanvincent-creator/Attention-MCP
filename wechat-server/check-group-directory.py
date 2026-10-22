"""Operator read-only smoke: current account directory, selected group, cursor restoration."""
import json
import subprocess
from pathlib import Path
root=Path('/config/attention-filehelper')
def call(request):
    result=subprocess.run(['/lsiopy/bin/python3',str(root/'group-reader.py')],input=json.dumps(request),text=True,capture_output=True,check=True)
    value=json.loads(result.stdout)
    assert value['status']!='failed',value
    assert not value.get('cleanup_error'),value
    return value
catalog=call({'action':'catalog','source':'saved','page':0})
assert len(catalog['rows'])==8,catalog['rows']
opened=call({'action':'open','snapshot_id':catalog['snapshot_id'],'row':5})
assert opened['status']=='read'
page=call({'action':'page','cursor':opened['cursor'],'direction':'older'})
assert page['status']=='read'
repeat=call({'action':'page','cursor':page['cursor'],'direction':'current'})
assert not repeat['new_occurrences'],repeat
(root/'group-directory-check.json').write_text(json.dumps({'catalog':catalog,'opened':opened,'older':page,'repeat':repeat}))
print(json.dumps({'saved_rows':len(catalog['rows']),'group_open':True,'pagination_cursor':True,'repeat_new_occurrences':len(repeat['new_occurrences']),'cleanup':True,'new_messages_sent':0}))
