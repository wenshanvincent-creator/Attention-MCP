"""Read a small native unread page twice; confirm reads leave the index intact."""
import json

from native_reader import NativeReader


def main():
    reader = NativeReader()
    groups = reader.list_groups()['groups']
    candidates = [group for group in groups if group['native_session'] and group['native_session']['unread_count_raw'] > 1]
    if not candidates:
        raise RuntimeError('No existing positive native unread group available for a two-page check')
    group = max(candidates, key=lambda row: row['native_session']['unread_count_raw'])['conversation_id']
    first = reader.read_unread(group, limit=1)
    second = reader.read_unread(group, limit=1, cursor=first['next_cursor'])
    reread = reader.read_unread(group, limit=1)
    ids = lambda page: [message['message_id'] for message in page['messages']]
    checks = {'native_count_matches_index': first['index_matches_counter'],
              'first_unread_pointer_present': first['native_first_unread_server_id'] is not None,
              'first_record_is_native_first_unread_pointer': first['messages'][0]['server_message_id'] == first['native_first_unread_server_id'],
              'two_pages_resolve_to_records': len(first['messages']) == len(second['messages']) == 1,
              'pages_do_not_overlap': not set(ids(first)) & set(ids(second)),
              'first_page_repeats_with_same_identity': ids(first) == ids(reread),
              'native_index_revision_unchanged_by_reads': first['index_revision'] == reread['index_revision'],
              'no_missing_or_ambiguous_rows': not (first['missing_server_ids'] or first['ambiguous_server_ids'] or second['missing_server_ids'] or second['ambiguous_server_ids'])}
    print(json.dumps({'status': 'native_unread_read_check', 'checks': checks,
                      'native_unread_count': first['native_unread_count'],
                      'ui_semantics_verified': False, 'ui_actions': 0, 'new_messages_sent': 0}))
    if not all(checks.values()):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
