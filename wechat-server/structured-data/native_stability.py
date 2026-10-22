"""One-hour native read/consumer recovery observation, without UI or sends."""
import json
import os
import resource
import time
from pathlib import Path

from consumer_state import ConsumerState
from native_reader import NativeReader
from snapshot_diagnostics import failure_details


def main():
    private = Path('/opt/wechat-server/mcp-state/structured-data')
    name = 'stable-native-20261017-01'
    path = private / f'{name}.json'
    if path.exists():
        raise ValueError('Stability round already exists; inspect, do not relaunch')
    previous = json.loads((private / 'native-fresh-20261017-p2b.json').read_text())
    if not previous.get('cleanup_complete'):
        raise RuntimeError('Prior receiver cleanup is incomplete')
    os.nice(10)
    reader = NativeReader()
    identity = reader.identity
    ledger = ConsumerState(private / 'native-observations.sqlite')
    consumer = 'native-fresh-20261017-p2b'
    state = {'round': name, 'pid': os.getpid(), 'status': 'starting',
             'started_at': time.time(), 'samples': 0, 'errors': 0,
             'fresh_native_messages_verified': False, 'fresh_matching_records': 0,
             'new_rows_observed': 0, 'max_committed_wal_frames': 0,
             'max_excluded_preallocation_pages': 0, 'reader_reconnections': 0,
             'ui_actions': 0, 'messages_sent': 0}
    state['expires_at'] = state['started_at'] + 3600
    seen = set()

    def save():
        state['last_heartbeat'] = time.time()
        state['peak_rss_kib'] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        temporary = path.with_suffix('.tmp')
        with os.fdopen(os.open(temporary, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600), 'w') as output:
            json.dump(state, output)
        temporary.replace(path)

    save()
    try:
        while time.time() < state['expires_at']:
            if (private / f'{name}.stop').exists():
                state['status'] = 'stopped_by_request'
                break
            batch = ledger.poll(reader, 'filehelper', consumer, limit=20)
            if batch['batch_id'] is not None:
                for message in batch['messages']:
                    if message['message_id'] in seen:
                        raise RuntimeError('An acknowledged native message was delivered twice')
                    seen.add(message['message_id'])
                    state['new_rows_observed'] += 1
                    if message['text'] == 'native-test-1017':
                        state['fresh_matching_records'] += 1
                        if not message['server_message_id']:
                            raise RuntimeError('Fresh record has no native server ID')
                ledger.acknowledge(reader, 'filehelper', consumer, batch['batch_id'])
            for source in batch['sources']:
                snapshot = source['snapshot']
                state['max_committed_wal_frames'] = max(state['max_committed_wal_frames'], snapshot['committed_frames'])
                state['max_excluded_preallocation_pages'] = max(state['max_excluded_preallocation_pages'], snapshot['excluded_zero_preallocation_pages'])
            if state['samples'] == 0:
                if state['fresh_matching_records'] != 2:
                    raise RuntimeError('The original two fresh records did not recover exactly once')
                state['fresh_native_messages_verified'] = True
                state['status'] = 'observing'
            state['samples'] += 1
            if state['samples'] % 12 == 0:
                fresh_reader = NativeReader()
                if fresh_reader.identity != identity:
                    raise RuntimeError('WeChat main process changed during observation')
                reader = fresh_reader
                state['reader_reconnections'] += 1
            save()
            time.sleep(5)
        else:
            state['status'] = 'observation_complete'
    except Exception as error:
        state.update({'status': 'failed', 'errors': 1, 'diagnostic': failure_details(error, private, name)})
    finally:
        ledger.close()
        state['cleanup_complete'] = True
        state['finished_at'] = time.time()
        save()


if __name__ == '__main__':
    main()
