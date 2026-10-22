"""Verify existing native records survive reader/state reconnects without sends.

This only writes our own private consumer test ledger. It never updates WeChat.
"""
import collections
import json
import os
import resource
from pathlib import Path

from consumer_state import ConsumerState
from native_reader import NativeReader


def main():
    directory = Path('/opt/wechat-server/mcp-state/structured-data')
    ledger_path = directory / 'p2-progress-check.sqlite'
    # Each invocation is a separate research consumer. Existing receipt/ledger
    # files are preserved, and no prior message sending task is executed.
    consumer = 'proof_' + os.urandom(8).hex()
    reader = NativeReader()
    first_page = reader.read_messages('filehelper', limit=5)
    ledger = ConsumerState(ledger_path)
    ledger.start(reader, 'filehelper', consumer, 'existing_local')
    first = ledger.poll(reader, 'filehelper', consumer, 5)
    ledger.close()
    del reader
    reader = NativeReader()
    next_page = reader.read_messages('filehelper', limit=5, cursor=first_page['next_cursor'])
    ledger = ConsumerState(ledger_path)
    replay = ledger.poll(reader, 'filehelper', consumer, 5)
    pending_replayed = replay['replayed'] and first['batch_id'] == replay['batch_id'] and first['messages'] == replay['messages']
    ledger.acknowledge(reader, 'filehelper', consumer, first['batch_id'])
    repeated_ack = ledger.acknowledge(reader, 'filehelper', consumer, first['batch_id'])
    all_messages = list(first['messages'])
    while True:
        batch = ledger.poll(reader, 'filehelper', consumer, 100)
        if batch['batch_id'] is None:
            break
        all_messages.extend(batch['messages'])
        ledger.acknowledge(reader, 'filehelper', consumer, batch['batch_id'])
    exhausted = ledger.poll(reader, 'filehelper', consumer, 100)
    ledger.close()
    ledger = ConsumerState(ledger_path)
    after_reconnect = ledger.poll(NativeReader(), 'filehelper', consumer, 100)
    ledger.close()
    bodies = collections.defaultdict(list)
    for message in all_messages:
        if message['text'] is not None:
            bodies[message['text']].append(message['message_id'])
    twins = [identities for identities in bodies.values() if len(identities) > 1]
    checks = {'pending_batch_replayed_after_reconnect': pending_replayed,
              'repeated_ack_is_idempotent': repeated_ack['already_acknowledged'],
              'page_cursor_resumed_after_reader_recreation': len(next_page['messages']) == 5 and not {message['message_id'] for message in first_page['messages']} & {message['message_id'] for message in next_page['messages']},
              'acknowledged_message_ids_unique': len({message['message_id'] for message in all_messages}) == len(all_messages),
              'empty_after_exhaustion': exhausted['batch_id'] is None and exhausted['messages'] == [],
              'empty_after_second_reconnect': after_reconnect['batch_id'] is None and after_reconnect['messages'] == [],
              'identical_text_occurrences_kept_distinct': bool(twins) and all(len(set(identities)) == len(identities) for identities in twins)}
    print(json.dumps({'status': 'native_consumer_progress_checked', 'checks': checks,
                      'native_rows_delivered': len(all_messages), 'same_text_occurrences': sum(map(len, twins)),
                      'private_ledger_mode': oct(ledger_path.stat().st_mode & 0o777),
                      'peak_rss_kib': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                      'wechat_restarted': False, 'ui_actions': 0, 'new_messages_sent': 0}))
    if not all(checks.values()):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
