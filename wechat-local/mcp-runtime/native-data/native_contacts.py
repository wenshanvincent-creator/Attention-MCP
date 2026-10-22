"""Read cached personal contact candidates; directory access never grants send access."""
import json
from pathlib import Path
from native_reader import _pack, _unpack

def list_contacts(reader, query='', limit=50, cursor=None):
    if not isinstance(query,str) or len(query)>100:
        raise ValueError('Contact query must be a string of at most100 characters')
    if not isinstance(limit,int) or isinstance(limit,bool) or not 1<=limit<=100:
        raise ValueError('Contact page limit must be between1 and100')
    marker=_unpack(cursor) if cursor else None
    if marker is not None and (marker.get('kind')!='native_contacts' or marker.get('account')!=reader.account_ref or marker.get('query')!=query or not isinstance(marker.get('after'),str)):
        raise ValueError('Contact cursor belongs to another account or query')
    after=marker['after'] if marker else ''
    connection,snapshot=reader._open(reader._database('contact.db'))
    try:
        rows=[dict(row) for row in connection.execute('''
            SELECT username AS contact_id,nick_name AS name,remark,alias,
                   local_type AS native_local_type,flag AS native_contact_flag,
                   verify_flag AS native_verify_flag,delete_flag AS native_delete_flag
            FROM contact
            WHERE username NOT LIKE '%@chatroom' AND local_type=1
              AND delete_flag=0 AND verify_flag=0 AND username>?
              AND (?='' OR instr(lower(coalesce(nick_name,'')),lower(?))>0
                   OR instr(lower(coalesce(remark,'')),lower(?))>0
                   OR instr(lower(coalesce(alias,'')),lower(?))>0
                   OR instr(lower(username),lower(?))>0)
            ORDER BY username LIMIT ?''',(after,query,query,query,query,query,limit+1))]
    finally:
        connection.close()
    more=len(rows)>limit
    contacts=rows[:limit]
    registry=json.loads(Path('/opt/wechat-server/profile/attention-filehelper/conversations.json').read_text())
    enrolled={item['native_contact_id']:key for key,item in registry.items()
              if item.get('native_contact_id') and item.get('kind')=='friend'}
    for contact in contacts:
        contact['send_recipient_id']=enrolled.get(contact['contact_id'])
        contact['send_enrolled']=contact['send_recipient_id'] is not None
    return {'account_ref':reader.account_ref,'contacts':contacts,
            'next_cursor':_pack({'kind':'native_contacts','account':reader.account_ref,'query':query,'after':contacts[-1]['contact_id']}) if more else None,
            'query':query,'snapshot':snapshot,
            'coverage':'locally cached personal contact candidates: native local_type=1, verify_flag=0, delete_flag=0; not proof of current friendship or a complete synchronized address book',
            'wechat_read_state_modified':False,'send_permissions_expanded':False}
