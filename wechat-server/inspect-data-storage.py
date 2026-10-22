"""Storage format inventory only: no message rows, account names, keys or raw headers."""
import hashlib
import json
import os
from pathlib import Path

records=[]
for directory,subdirs,files in os.walk('/config'):
    subdirs[:]=[name for name in subdirs if name not in ('.cache','node_modules','attention-filehelper')]
    for name in files:
        if not name.lower().endswith(('.db','.sqlite','.sqlite3')):
            continue
        path=Path(directory)/name
        try:
            with path.open('rb') as stream: header=stream.read(16)
            lowered=name.lower()
            category=next((key for key in ('message','contact','session','chat','search','resource') if key in lowered),'other')
            records.append({'file_ref':hashlib.sha256(str(path.relative_to('/config')).encode()).hexdigest()[:16],
                            'category':category,'bytes':path.stat().st_size,
                            'sqlite_header':header==b'SQLite format 3\0','empty':not header})
        except OSError as error:
            records.append({'error':type(error).__name__})
print(json.dumps({'scope':'database file metadata only; no UI actions or row reads','files':records}))
