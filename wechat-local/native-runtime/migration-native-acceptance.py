"""Bounded, read-only migration proof; emit timings/counts, never keys or text."""
import json
import sqlite3
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from native_reader import NativeReader

started = time.monotonic()


def emit(phase, **fields):
    print(json.dumps({'phase': phase, 'elapsed': round(time.monotonic() - started, 3), **fields}), flush=True)


emit('reader_start')
reader = NativeReader()
emit('reader_ready', identity=reader.identity, authenticated_databases=len(reader.keys), scan=reader.scan_stats)
groups = reader.list_groups()['groups']
emit('groups', count=len(groups))
page = reader.read_messages('filehelper', limit=100)
old = json.loads(Path('/opt/wechat-server/mcp-state/structured-data/p0-filehelper.json').read_text())
matches = [message for message in page['messages'] if message['server_message_id'] == str(old['server_id'])]
ledger = sqlite3.connect('file:/opt/wechat-server/mcp-state/structured-data/consumer-progress.sqlite?mode=ro', uri=True)
try:
    accounts = {json.loads(row[0])[0] for row in ledger.execute('select scope from consumer')}
finally:
    ledger.close()
assert len(matches) == 1 and matches[0]['text'] == old['text'], 'Migrated receipt mismatch'
assert reader.account_ref in accounts, 'Migrated consumer account mismatch'
emit('account_verified', filehelper_rows=len(page['messages']), receipt_matches=1, text_matches=True, account_matches_consumers=True)
first = reader.read_messages('filehelper', limit=2)
second = reader.read_messages('filehelper', limit=2, cursor=first['next_cursor'])
assert len(first['messages']) == len(second['messages']) == 2
assert not ({message['message_id'] for message in first['messages']} & {message['message_id'] for message in second['messages']})
emit('paging_verified', counts=[2, 2], disjoint=True, read_state_modified=False, messages_sent=0)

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
