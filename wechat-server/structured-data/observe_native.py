"""A bounded, receive-only filehelper check; no UI or outgoing messages."""
import hashlib
import json
import os
import resource
import sys
import time
from pathlib import Path

from consumer_state import ConsumerState
from native_reader import NativeReader
from snapshot_diagnostics import failure_details


def main():
    round_id = sys.argv[1]
    if not round_id.replace('-', '').isalnum() or len(round_id) > 64:
        raise ValueError('Invalid observation round')
    private = Path('/opt/wechat-server/mcp-state/structured-data')
    state_path = private / f'{round_id}.json'
    if state_path.exists():
        raise ValueError('Round already exists; no listener restarted')
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    reader = NativeReader()
    ledger = ConsumerState(private / 'native-observations.sqlite')
    ledger.start(reader, 'filehelper', round_id, 'from_now')
    started = time.time()
    expected_hash = hashlib.sha256('native-test-1017'.encode()).hexdigest()
    state = {'round': round_id, 'pid': os.getpid(), 'status': 'armed',
             'started_at': started, 'expires_at': started + 900,
             'matched_native_count': 0, 'matched_message_ids_distinct': True,
             'messages_sent': 0, 'ui_actions': 0, 'errors': 0,
             'wal_committed_frames_observed': 0, 'new_local_rows_observed': 0}
    matched_ids = set()

    def save():
        state['last_heartbeat'] = time.time()
        temporary = state_path.with_suffix('.tmp')
        with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as output:
            json.dump(state, output)
        temporary.replace(state_path)

    save()
    try:
        while time.time() < state['expires_at']:
            batch = ledger.poll(reader, 'filehelper', round_id, limit=20)
            if batch['batch_id'] is not None:
                state['new_local_rows_observed'] += len(batch['messages'])
                for source in batch['sources']:
                    state['wal_committed_frames_observed'] = max(state['wal_committed_frames_observed'], source['snapshot']['committed_frames'])
                for message in batch['messages']:
                    if message['text'] is not None and hashlib.sha256(message['text'].encode()).hexdigest() == expected_hash:
                        state['matched_native_count'] += 1
                        if message['message_id'] in matched_ids:
                            state['matched_message_ids_distinct'] = False
                        matched_ids.add(message['message_id'])
                ledger.acknowledge(reader, 'filehelper', round_id, batch['batch_id'])
            save()
            if state['matched_native_count'] >= 2:
                state['status'] = 'two_native_records_observed'
                break
            time.sleep(1)
        else:
            state['status'] = 'expired'
    except Exception as error:
        state.update({'status': 'failed', 'errors': 1, 'error_type': type(error).__name__})
        state['diagnostic'] = failure_details(error, private, round_id)
    finally:
        ledger.close()
        state['cleanup_complete'] = True
        state['finished_at'] = time.time()
        save()


if __name__ == '__main__':
    main()
