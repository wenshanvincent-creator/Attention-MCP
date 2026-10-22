"""Private research check: schema/counts and the existing filehelper receipt.

No account names, message text, or keys are emitted. No UI operations or sends.
"""
import hashlib
import json
import resource
from pathlib import Path

from native_keys import discover, process_identity, scan
from wal_snapshot import connect

resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def main():
    identity = process_identity()
    databases = discover(identity)
    keys, stats = scan(databases, identity)
    results = []
    receipt = json.loads(Path('/opt/wechat-server/mcp-state/structured-data/p0-filehelper.json').read_text())
    table = 'Msg_' + hashlib.md5(b'filehelper').hexdigest()
    for item in databases:
        if item['path'].name not in ('contact.db', 'session.db', 'message_0.db', 'message_1.db', 'message_2.db', 'message_3.db', 'message_resource.db'):
            continue
        entry = {'file_ref': item['file_ref'], 'kind': item['path'].name}
        results.append(entry)
        try:
            connection, metadata = connect(item['path'], keys[item['file_ref']])
            try:
                entry['snapshot'] = metadata
                tables = [row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")]
                selected = [name for name in tables if not name.startswith('Msg_')]
                if table in tables:
                    selected.append(table)
                entry['message_table_count'] = sum(name.startswith('Msg_') for name in tables)
                entry['tables'] = {}
                for name in selected:
                    quoted = '"' + name.replace('"', '""') + '"'
                    entry['tables'][name] = {'columns': [dict(row) for row in connection.execute(f'PRAGMA table_info({quoted})')],
                                            'rows': connection.execute(f'SELECT count(*) FROM {quoted}').fetchone()[0]}
                if table in tables:
                    rows = connection.execute(f'SELECT local_id,server_id,local_type,real_sender_id,create_time,message_content FROM "{table}" WHERE server_id=?', (int(receipt['server_id']),)).fetchall()
                    entry['known_filehelper_check'] = {'matches': len(rows), 'native_fields_match_p0': len(rows) == 1 and all(rows[0][name] == receipt[target] for name, target in [('local_id','local_id'), ('create_time','sent_at'), ('local_type','native_type'), ('message_content','text')])}
                entry['status'] = 'authenticated_snapshot_read'
            finally:
                connection.close()
        except Exception as error:
            entry.update({'status': 'failed', 'error_type': type(error).__name__, 'error': str(error)})
    if process_identity() != identity:
        raise RuntimeError('WeChat process changed during native inspection')
    print(json.dumps({'status': 'native_schema_inspection', 'key_scan': stats, 'databases': results,
                      'keys_written': False, 'ui_actions': 0, 'new_messages_sent': 0}))


if __name__ == '__main__':
    main()
