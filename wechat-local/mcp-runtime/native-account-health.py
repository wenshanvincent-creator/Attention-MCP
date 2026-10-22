"""Account readiness without key scanning, chat reads or window inputs."""
import json
import sys
sys.path.insert(0,'/opt/wechat-server/native-data')
from native_keys import PROFILE,active_account_roots,process_identity

try:
    identity=process_identity()
    count=len(active_account_roots(identity))
    print(json.dumps({'ready':count==1,'state':'active' if count==1 else ('login_required' if count==0 else 'ambiguous_accounts'),
                      'wechat_pid':identity[0],'active_account_count':count,
                      'cached_account_count':len(list(PROFILE.rglob('db_storage'))),
                      'next_action':'none' if count==1 else ('Confirm login before any group/contact reads; do not retry each conversation' if count==0 else 'Resolve account ambiguity before reading')}))
except Exception as error:
    print(json.dumps({'ready':False,'state':'account_probe_failed','error_type':type(error).__name__,
                      'reason':str(error) if isinstance(error,RuntimeError) else 'Account readiness probe failed'}))
