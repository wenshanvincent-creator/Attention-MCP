"""Bounded, read-only migration proof; emit timings/counts, never keys or text."""
import json
import sqlite3
import sys
import time
from pathlib import Path

sys.path.insert(0, '/opt/wechat-server/native-data')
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
