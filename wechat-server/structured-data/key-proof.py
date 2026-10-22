"""Bounded, read-only SQLCipher format proof for the one owned WeChat process.

No ptrace, signals, injection, installs, memory dumps, keys in output, or DB writes.
Raw keys exist only inside this process. This is not a message API.
Format references: SQLCipher design/API and pinned WeChat-AI source manifest.
"""
import hashlib
import hmac
import json
import re
import resource
import sqlite3
import struct
import sys
import time
from pathlib import Path

resource.setrlimit(resource.RLIMIT_CORE,(0,0))
from cryptography.hazmat.primitives.ciphers import Cipher,algorithms,modes

PID=457917
NAMESPACE_PID=409
START_TICKS='11749894'
PROFILE=Path('/opt/wechat-server/profile')
PAGE_SIZE=4096
RESERVED=80
MAX_BYTES=256*1024*1024
MAX_SECONDS=20
RAW_KEY=re.compile(rb"x'([0-9a-fA-F]{64,192})'")

def encoded_candidates(blob,salts):
    """Hypothesis: a 99-byte WCDB literal XORed with a repeating 32-byte mask.

    Its final 32 hex characters are the known public DB salt. Recover a
    candidate mask from those bytes; only page HMAC can authenticate a key.
    No platform-specific XOR mask or object offset is assumed.
    """
    if len(blob)!=99: return {}
    found={}
    for salt in salts:
        known=salt.hex().encode('ascii')
        if blob[0]^blob[96]^known[30]!=ord('x') or blob[1]^blob[97]^known[31]!=ord("'") or blob[98]^blob[66]^known[0]!=ord("'"):
            continue
        mask=bytearray(32)
        for index,value in enumerate(known,66): mask[index%32]=blob[index]^value
        decoded=bytes(value^mask[index%32] for index,value in enumerate(blob))
        if RAW_KEY.fullmatch(decoded):
            found[salt]=bytes.fromhex(decoded[2:66].decode('ascii'))
    return found

def page_valid(page,key,number=1,salt=None):
    salt=page[:16] if salt is None else salt
    offset=16 if number==1 else 0
    auth_key=hashlib.pbkdf2_hmac('sha512',key,bytes(x^0x3a for x in salt),2,dklen=32)
    data=page[offset:PAGE_SIZE-64]
    return any(hmac.compare_digest(hmac.new(auth_key,data+struct.pack(order,number),'sha512').digest(),page[-64:])
               for order in ('<I','>I'))

def decrypt_page(page,key,number=1):
    offset=16 if number==1 else 0
    decryptor=Cipher(algorithms.AES(key),modes.CBC(page[-RESERVED:-64])).decryptor()
    plain=decryptor.update(page[offset:-RESERVED])+decryptor.finalize()
    return (b'SQLite format 3\0' if number==1 else b'')+plain+bytes(RESERVED)

def message_proof(databases,keys):
    """Decode base-file checkpoints into RAM; never modify or materialize DB files."""
    expected={
        '\u53d1\u9001\u6d4b\u8bd51017-A':1792232079,
        '\u5b9a\u65f6\u6d4b\u8bd51017-B':1792232139,
    }
    table='Msg_'+hashlib.md5(b'filehelper').hexdigest()
    checked=[]
    for item in databases:
        if not re.fullmatch(r'message_\d+\.db',item['path'].name): continue
        key=keys.get(item['file_ref'])
        if key is None: continue
        before=item['path'].stat()
        if before.st_size>64*1024*1024: raise RuntimeError('Proof DB exceeds memory budget')
        encrypted=item['path'].read_bytes()
        after=item['path'].stat()
        if (before.st_size,before.st_mtime_ns)!=(after.st_size,after.st_mtime_ns):
            raise RuntimeError('Base file changed during capture')
        first=decrypt_page(encrypted[:PAGE_SIZE],key)
        count=struct.unpack('>I',first[28:32])[0]
        check={'file_ref':item['file_ref'],'base_page_count':count,'contains_filehelper':False}
        checked.append(check)
        if count==0 or count*PAGE_SIZE>len(encrypted):
            check['status']='base_checkpoint_incomplete'; continue
        plain=bytearray(count*PAGE_SIZE)
        for index in range(count):
            page=encrypted[index*PAGE_SIZE:(index+1)*PAGE_SIZE]
            if not page_valid(page,key,index+1,salt=encrypted[:16]):
                raise RuntimeError('Base page authentication failed')
            plain[index*PAGE_SIZE:(index+1)*PAGE_SIZE]=decrypt_page(page,key,index+1)
        # Analyze this base checkpoint as an in-memory rollback-mode image. This
        # does not apply WAL or claim that the live/latest state was captured.
        plain[18:20]=bytes((1,1))
        connection=sqlite3.connect(':memory:')
        try:
            connection.deserialize(bytes(plain)); connection.execute('PRAGMA query_only=ON')
            tables={row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if table not in tables: check['status']='filehelper_not_in_base'; continue
            check['contains_filehelper']=True
            columns={row[1] for row in connection.execute(f'PRAGMA table_info("{table}")')}
            wanted=('local_id','server_id','local_type','real_sender_id','create_time','message_content')
            if not set(wanted).issubset(columns): check['status']='message_schema_differs'; continue
            rows=connection.execute(f'SELECT {",".join(wanted)} FROM "{table}" ORDER BY local_id DESC LIMIT 100').fetchall()
            check['rows_examined']=len(rows)
            for local_id,server_id,kind,sender_id,sent_at,body in rows:
                if isinstance(body,bytes):
                    try: body=body.decode('utf-8')
                    except UnicodeDecodeError: continue
                if body not in expected: continue
                sender=connection.execute('SELECT user_name FROM Name2Id WHERE rowid=?',(sender_id,)).fetchone()
                mapping=connection.execute('SELECT rowid FROM Name2Id WHERE user_name=?',('filehelper',)).fetchone()
                unit='seconds' if abs(sent_at-expected[body])<=15 else 'milliseconds' if abs(sent_at/1000-expected[body])<=15 else 'unverified'
                receipt={'status':'native_message_observed','conversation_id':'filehelper',
                         'local_id':local_id,'server_id':str(server_id),'id_source':'authenticated SQLCipher Msg table',
                         'sender_id':sender_id,'sender_username':sender[0] if sender else None,
                         'sent_at':sent_at,'time_unit':unit,'native_type':kind,'text':body,
                         'source':{'file_ref':item['file_ref'],'coverage':'authenticated base-file checkpoint; WAL not applied',
                                   'table':table,'conversation_mapping_verified':mapping is not None}}
                private=PROFILE.parent/'mcp-state'/'structured-data'; private.mkdir(mode=0o700,exist_ok=True)
                path=private/'p0-filehelper.json'
                import os
                with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600),'w',encoding='utf-8') as output:
                    json.dump(receipt,output,ensure_ascii=False)
                return {'status':'native_message_observed','conversation_id':'filehelper','local_id':local_id,
                        'server_id_present':bool(server_id),'sender_mapping_verified':sender is not None,
                        'conversation_mapping_verified':mapping is not None,'time_unit':unit,'native_type':kind,
                        'known_text_match':True,'text_sha256':hashlib.sha256(body.encode()).hexdigest(),
                        'timestamp_matches_prior_send_receipt':unit!='unverified',
                        'private_receipt':'/opt/wechat-server/mcp-state/structured-data/p0-filehelper.json',
                        'coverage':'base checkpoint only; no latest/incremental claim','checked':checked}
            check['status']='known_test_text_not_in_base_or_compressed'
        finally: connection.close()
    return {'status':'no_known_message_in_base_checkpoint','checked':checked,'wal_applied':False}

def discover():
    databases=[]
    for root in PROFILE.rglob('db_storage'):
        for path in sorted(root.rglob('*.db')):
            category=next((label for label in ('message','contact','session') if label in path.name.lower()),None)
            if category is None: continue
            with path.open('rb') as stream: page=stream.read(PAGE_SIZE)
            if len(page)!=PAGE_SIZE or page.startswith(b'SQLite format 3\0'): continue
            databases.append({'path':path,'page':page,'category':category,
                              'file_ref':hashlib.sha256(str(path.relative_to(PROFILE)).encode()).hexdigest()[:16]})
    return databases

def scan(databases):
    proc=Path('/proc')/str(PID)
    if (proc/'comm').read_text().strip()!='wechat': raise RuntimeError('Unexpected process')
    if (proc/'stat').read_text().rsplit(')',1)[1].split()[19]!=START_TICKS: raise RuntimeError('Process identity changed')
    namespace=next(line.split(':',1)[1].split() for line in (proc/'status').read_text().splitlines() if line.startswith('NSpid:'))
    if int(namespace[-1])!=NAMESPACE_PID: raise RuntimeError('Process namespace changed')
    regions=[]; region=None
    for line in (proc/'smaps').read_text().splitlines():
        if re.match(r'^[0-9a-f]+-[0-9a-f]+ ',line):
            parts=line.split(maxsplit=5); label=parts[5] if len(parts)>5 else ''
            start,end=(int(x,16) for x in parts[0].split('-'))
            eligible='r' in parts[1] and 'w' in parts[1] and (not label or label=='[heap]' or label.startswith('[anon'))
            region={'start':start,'end':end,'eligible':eligible,'rss':0}
            regions.append(region)
        elif region is not None and line.startswith('Rss:'):
            region['rss']=int(line.split()[1])
    regions=sorted((r for r in regions if r['eligible'] and r['rss'] and r['end']-r['start']<=MAX_BYTES),
                   key=lambda r:r['rss'],reverse=True)
    encoded='--encoded' in sys.argv
    salts={item['page'][:16] for item in databases}
    readable=[]
    for line in (proc/'maps').read_text().splitlines():
        parts=line.split()
        if 'r' in parts[1]: readable.append(tuple(int(x,16) for x in parts[0].split('-')))
    def read_pointer(memory,address,length):
        if not any(start<=address and address+length<=end for start,end in readable): return b''
        try: return __import__('os').pread(memory.fileno(),length,address)
        except OSError: return b''
    found={}; seen=set(); seen_pointers=set(); bytes_read=0; candidates=0; blob_count=0; started=time.monotonic()
    with (proc/'mem').open('rb',buffering=0) as memory:
        for region in regions:
            start,end=region['start'],region['end']
            position=start; carry=b''
            while position<end and bytes_read<MAX_BYTES and time.monotonic()-started<MAX_SECONDS:
                try:
                    memory.seek(position); chunk=memory.read(min(1024*1024,end-position,MAX_BYTES-bytes_read))
                except OSError: break
                if not chunk: break
                bytes_read+=len(chunk); position+=len(chunk)
                data=carry+chunk
                key_candidates=[]
                if encoded:
                    # WCDB UnsafeData publicly declares adjacent buffer/size
                    # fields. Inspect only mapped buffers whose stored size is 99.
                    marker=struct.pack('<Q',99); offset=data.find(marker)
                    while offset>=0:
                        address=position-len(chunk)-len(carry)+offset
                        if address%8==0:
                            pointer_bytes=read_pointer(memory,address-8,8)
                            if len(pointer_bytes)==8:
                                pointer=struct.unpack('<Q',pointer_bytes)[0]
                                if pointer not in seen_pointers:
                                    seen_pointers.add(pointer)
                                    blob=read_pointer(memory,pointer,99)
                                    if len(blob)==99:
                                        blob_count+=1
                                        key_candidates.extend(encoded_candidates(blob,salts).values())
                        offset=data.find(marker,offset+1)
                else:
                    key_candidates=[bytes.fromhex(match.group(1)[:64].decode()) for match in RAW_KEY.finditer(data)]
                for key in key_candidates:
                    if key in seen: continue
                    seen.add(key); candidates+=1
                    for item in databases:
                        reference=item['file_ref']
                        if reference not in found and page_valid(item['page'],key): found[reference]=key
                carry=chunk[-256:]
                if len(found)==len(databases): break
            if len(found)==len(databases) or bytes_read>=MAX_BYTES or time.monotonic()-started>=MAX_SECONDS: break
    return found,{'bytes_read':bytes_read,'candidate_count':candidates,'seconds':round(time.monotonic()-started,3),
                  'coverage_strategy':'resident-first anonymous writable regions; zero-RSS regions skipped',
                  'candidate_mode':'WCDB buffer-size 99 and salt-derived repeating-mask hypothesis' if encoded else 'legacy raw hex literal',
                  'mapped_blob99_count':blob_count,
                  'all_requested_keys_found':len(found)==len(databases)}

def main():
    databases=discover()
    if not databases: raise RuntimeError('No requested database pages')
    keys,scan_stats=scan(databases)
    proof=[]
    for item in databases:
        key=keys.get(item['file_ref'])
        row={'file_ref':item['file_ref'],'category':item['category'],'hmac_verified':key is not None}
        if key is not None:
            page=decrypt_page(item['page'],key)
            row['decoded_header']={'page_size':struct.unpack('>H',page[16:18])[0],
                                   'read_version':page[19],'write_version':page[18],
                                   'reserved_bytes':page[20],'text_encoding':struct.unpack('>I',page[56:60])[0]}
        proof.append(row)
    message=message_proof(databases,keys) if '--one-message' in sys.argv else None
    print(json.dumps({'status':'keys_verified' if keys else 'no_matching_key','wechat_host_pid':PID,'wechat_namespace_pid':NAMESPACE_PID,
                      'scan':scan_stats,'databases':proof,'keys_written':False,'memory_dump_written':False,
                      'message_rows_read':'--one-message' in sys.argv,'message_proof':message,'client_modified':False}))

if __name__=='__main__':
    try: main()
    except Exception as error:
        print(json.dumps({'status':'failed','error_type':type(error).__name__,'keys_written':False,'client_modified':False}))
        raise SystemExit(1)
