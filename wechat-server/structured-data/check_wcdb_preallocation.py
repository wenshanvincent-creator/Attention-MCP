"""Replay a verified previous-generation native WAL on private encrypted copies.

WCDB resets its WAL header after checkpoint but leaves prior-generation frames.
Reconstruct only the preceding header, require the cumulative frame checksums,
and label it forensic replay (never a new live commit or a source-file change).
No keys or plaintext database files are written.
"""
import hashlib
import importlib.util
import json
import os
import struct
from pathlib import Path

from native_reader import NativeReader
from wal_snapshot import checksum, committed_frames, connect


def main():
    reader = NativeReader()
    item = reader._database('message_0.db')
    path = item['path']
    wal_path = Path(str(path) + '-wal')
    before_base, before_wal = path.stat(), wal_path.stat()
    if before_base.st_size > 64 * 1024 * 1024 or before_wal.st_size > 64 * 1024 * 1024:
        raise ValueError('Replay capture exceeds budget')
    base, wal = path.read_bytes(), wal_path.read_bytes()
    after_base, after_wal = path.stat(), wal_path.stat()
    identity = lambda stat: (stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
    if identity(before_base) != identity(after_base) or identity(before_wal) != identity(after_wal):
        raise RuntimeError('Live source changed during encrypted replay capture')
    fields = list(struct.unpack('>8I', wal[:32]))
    first = struct.unpack('>6I', wal[32:56])
    if ((first[2] + 1) & 0xffffffff) != fields[4]:
        raise ValueError('The file does not retain the immediately previous WAL generation')
    fields[3] = (fields[3] - 1) & 0xffffffff
    fields[4:6] = first[2:4]
    prefix = struct.pack('>6I', *fields[:6])
    fields[6:8] = checksum(prefix, order='<' if fields[0] == 0x377f0682 else '>')
    replay = struct.pack('>8I', *fields) + wal[32:]
    frames, wal_metadata = committed_frames(replay)
    if not frames or not wal_metadata['committed_frames']:
        raise ValueError('No checksum-valid committed native frames in reconstructed generation')
    directory = Path('/opt/wechat-server/mcp-state/structured-data/wal-replay-01')
    directory.mkdir(mode=0o700)
    fixture = directory / 'native.db'
    for target, data in [(fixture, base), (Path(str(fixture) + '-wal'), replay)]:
        with os.fdopen(os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'wb') as output:
            output.write(data)
    key = reader.keys[item['file_ref']]
    spec = importlib.util.spec_from_file_location('old_snapshot', '/opt/wechat-server/native-data/wal_snapshot.py')
    previous = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(previous)
    try:
        previous.capture(fixture, key)
        old_error = None
    except Exception as error:
        old_error = str(error) if type(error) is ValueError else type(error).__name__
    connection, metadata = connect(fixture, key)
    try:
        table = 'Msg_' + hashlib.md5(b'filehelper').hexdigest()
        matches = connection.execute(f'SELECT server_id FROM "{table}" WHERE message_content=?', ('native-test-1017',)).fetchall()
    finally:
        connection.close()
    result = {'status': 'real_native_wal_replay_checked', 'forensic_reconstruction_not_live_commit': True,
              'old_reader_error': old_error, 'new_reader_succeeded': True,
              'snapshot': metadata, 'known_fresh_messages': len(matches),
              'known_fresh_message_ids_distinct': len({str(row[0]) for row in matches}) == len(matches),
              'private_fixture_files_mode': [oct(target.stat().st_mode & 0o777) for target in (fixture, Path(str(fixture) + '-wal'))],
              'keys_written': False, 'plaintext_database_written': False,
              'original_files_modified': False, 'ui_actions': 0, 'messages_sent': 0}
    print(json.dumps(result))
    if old_error != 'Committed WAL leaves a page gap' or metadata['excluded_zero_preallocation_pages'] <= 0 or len(matches) != 2:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
