"""Stage the frozen native reader for a sidecar sharing only WeChat's PID namespace."""
import hashlib
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
manifest = json.loads((ROOT.parent / 'wechat-server/evidence/aliyun-paused-source-manifest.json').read_text(encoding='utf-8'))
destination = ROOT / 'native-runtime'
destination.mkdir(exist_ok=True)
for entry in manifest['sources']:
    if not entry['path'].startswith('native-data/'):
        continue
    source = ROOT / 'source' / entry['path']
    if hashlib.sha256(source.read_bytes()).hexdigest() != entry['sha256']:
        raise RuntimeError(f"Frozen source mismatch: {entry['path']}")
    shutil.copyfile(source, destination / source.name)

keys = destination / 'native_keys.py'
text = keys.read_text(encoding='utf-8')
start = text.index('def process_identity():')
end = text.index('\n\ndef encoded_candidates', start)
text = text[:start] + '''def process_identity():
    # Compose joins the desktop service's PID namespace, never the host namespace.
    # Check the sole main process and its UID/executable before reading any memory.
    matches = []
    for proc in Path('/proc').iterdir():
        if not proc.name.isdecimal():
            continue
        try:
            if (proc / 'comm').read_text(encoding='utf-8').strip() != 'wechat':
                continue
            status = (proc / 'status').read_text(encoding='utf-8').splitlines()
            uid = next(line.split()[1:] for line in status if line.startswith('Uid:'))
            if uid != ['1000'] * 4 or (proc / 'exe').readlink().name != 'wechat':
                raise RuntimeError('Unexpected WeChat process owner or executable')
            start = (proc / 'stat').read_text(encoding='utf-8').rsplit(')', 1)[1].split()[19]
            namespace = next(line.split(':', 1)[1].split() for line in status if line.startswith('NSpid:'))
            matches.append((int(proc.name), int(namespace[-1]), start))
        except FileNotFoundError:
            continue  # A process exited while the namespace was being enumerated.
    if len(matches) != 1:
        raise RuntimeError('Expected one WeChat main process in desktop PID namespace')
    return matches[0]
''' + text[end:]
text = text.replace('import subprocess\n', '').replace("CONTAINER='attention-wechat-server-desktop-1'\n", '')
start=text.index('def discover(identity):')
end=text.index('    databases=[]',start)
prefix=text[start:end]
guard="    if len(roots)!=1: raise RuntimeError('Expected one active WeChat account database root')\n"
if prefix.count(guard)!=1:raise RuntimeError('Frozen active-account discovery changed')
roots_function=prefix.replace('def discover(identity):','def active_account_roots(identity):').replace(guard,'    return roots\n')
text=text[:start]+roots_function+'''\n\ndef discover(identity):
    roots=active_account_roots(identity)
    if not roots:
        raise RuntimeError('WeChat login required: no active account database. Check wechat_status.nativeAccount; do not retry each group or contact.')
    if len(roots)!=1:
        raise RuntimeError('Multiple active account database roots; do not choose an account by guesswork')
'''+text[end:]
keys.write_text(text, encoding='utf-8', newline='\n')
shutil.copyfile(ROOT/'native-contacts.py',destination/'native_contacts.py')
cli=destination/'native_cli.py'
text=cli.read_text(encoding='utf-8')
text=text.replace('from native_reader import NativeReader','from native_reader import NativeReader\nfrom native_contacts import list_contacts')
text=text.replace("    if command == 'groups':", "    if command == 'contacts':\n        return list_contacts(reader, **arguments)\n    if command == 'groups':")
cli.write_text(text,encoding='utf-8',newline='\n')
shutil.copyfile(ROOT / 'native-preflight.py', destination / 'native-preflight.py')
shutil.copyfile(ROOT / 'runtime-preflight.mjs', destination / 'runtime-preflight.mjs')
proof = (ROOT.parent / 'wechat-server/structured-data/migration-native-acceptance.py').read_text(encoding='utf-8')
proof = proof.replace("sys.path.insert(0, '/opt/wechat-server/native-data')", "sys.path.insert(0, str(Path(__file__).resolve().parent))")
proof += '''
# Verify migrated positions against native shard generations without polling,
# ACKing, or modifying the preserved consumer ledger.
ledger = sqlite3.connect('file:/opt/wechat-server/mcp-state/structured-data/consumer-progress.sqlite?mode=ro', uri=True)
try:
    states = ledger.execute('SELECT scope,position,pending FROM consumer').fetchall()
finally:
    ledger.close()
verified = pending = inactive = 0
for scope, position, batch in states:
    account, conversation, consumer = json.loads(scope)
    if account != reader.account_ref:
        inactive += 1
        continue
    reader.insertions(conversation, position=json.loads(position) if position else None, limit=1)
    verified += 1
    pending += int(batch is not None)
assert verified > 0, 'No migrated active-account consumer position was verified'
emit('consumer_positions_verified', count=verified, pending_batches_preserved=pending,
     inactive_account_consumers_preserved=inactive, progress_modified=False)
available = [group for group in groups if group['native_session'] is not None]
assert available, 'No cached group native session for unread acceptance'
sample = max(available, key=lambda group: group['native_session']['unread_count_raw'] or 0)
unread = reader.read_unread(sample['conversation_id'], limit=2)
emit('native_unread_verified', native_count=unread['native_unread_count'],
     indexed_count=unread['indexed_unread_count'], index_matches_counter=unread['index_matches_counter'],
     returned=len(unread['messages']), missing=len(unread['missing_server_ids']),
     ambiguous=len(unread['ambiguous_server_ids']),
     read_state_modified=unread['wechat_read_state_modified'],
     consumer_progress_modified=unread['consumer_progress_modified'])
'''
(destination / 'migration-native-acceptance.py').write_text(proof, encoding='utf-8', newline='\n')
print('Staged six authenticated native modules and local process-identity adapter')
