"""Bounded native validation using existing records, without requesting sends."""
import hashlib
import json
import resource
import time
from pathlib import Path

from native_reader import NativeReader

resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def check():
    started = time.monotonic()
    reader = NativeReader()
    directory = reader.list_groups()
    first = reader.read_messages('filehelper', limit=5)
    second = reader.read_messages('filehelper', limit=5, cursor=first['next_cursor'])
    reread = reader.read_messages('filehelper', limit=5)
    target = [group for group in directory['groups'] if group['name'] == '\u62c9\u62c9\u597d\u751c' or group['remark'] == '\u62c9\u62c9\u597d\u751c']
    group_check = {'unique_known_group': len(target) == 1}
    if len(target) == 1:
        messages = reader.read_messages(target[0]['conversation_id'], limit=30)
        group_check.update({'rows_examined': len(messages['messages']),
                            'known_prior_text_matches': sum(message['text'] == '\u62c9\u62c9\u597d\u751c' for message in messages['messages']),
                            'sender_mappings_present': sum(message['sender_id'] is not None for message in messages['messages']),
                            'content_status_counts': {}, 'compression_flags': {}})
        for message in messages['messages']:
            for field, output in [('content_status', 'content_status_counts'), ('native_compression_flag', 'compression_flags')]:
                value = str(message[field])
                group_check[output][value] = group_check[output].get(value, 0) + 1
        contact, _ = reader._open(reader._database('contact.db'))
        try:
            room = target[0]['conversation_id']
            group_check['sender_contact_matches'] = sum(contact.execute('SELECT 1 FROM contact WHERE username=?', (message['sender_id'],)).fetchone() is not None for message in messages['messages'])
            group_check['sender_membership_matches'] = sum(contact.execute('''SELECT 1 FROM chatroom_member m
                JOIN name2id room ON room.rowid=m.room_id
                JOIN name2id member ON member.rowid=m.member_id
                WHERE room.username=? AND member.username=?''', (room, message['sender_id'])).fetchone() is not None for message in messages['messages'])
        finally:
            contact.close()
        # Retain in the existing private evidence directory with mode 0600:
        # the one known message only, not the other group history inspected.
        known = [message for message in messages['messages'] if message['text'] == '\u62c9\u62c9\u597d\u751c']
        if len(known) == 1:
            import os
            receipt = Path('/opt/wechat-server/mcp-state/structured-data/p1-known-group.json')
            with os.fdopen(os.open(receipt, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as output:
                json.dump(known[0], output)
    first_ids = [message['message_id'] for message in first['messages']]
    second_ids = [message['message_id'] for message in second['messages']]
    return {'status': 'native_reader_check', 'seconds': round(time.monotonic() - started, 3),
            'peak_rss_kib': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
            'directory': {'groups': len(directory['groups']),
                          'with_room_record': sum(bool(group['room_record_present']) for group in directory['groups']),
                          'with_session': sum(group['native_session'] is not None for group in directory['groups']),
                          'positive_native_unread_raw': sum(group['native_session'] is not None and group['native_session']['unread_count_raw'] > 0 for group in directory['groups']),
                          'unread_semantics_verified': False},
            'pagination': {'first_count': len(first_ids), 'second_count': len(second_ids),
                           'overlap_count': len(set(first_ids) & set(second_ids)),
                           'same_page_same_ids': first_ids == [message['message_id'] for message in reread['messages']],
                           'plain_text_rows': sum(message['content_status'] == 'decoded_native_text' for message in first['messages']),
                           'source_count': len(first['sources'])},
            'group': group_check, 'new_messages_sent': 0, 'ui_actions': 0, 'keys_written': False}


if __name__ == '__main__':
    print(json.dumps(check()))
