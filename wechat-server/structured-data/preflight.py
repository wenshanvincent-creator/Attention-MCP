"""Read-only environment metadata. Never opens process memory or database rows."""
import ctypes.util
import importlib.util
import json
import pathlib
import sqlite3
import subprocess

container='attention-wechat-server-desktop-1'
state=json.loads(subprocess.check_output(['docker','inspect',container],text=True))[0]['State']
top=subprocess.check_output(['docker','top',container,'-eo','pid,comm'],text=True)
processes=[]
for line in top.splitlines()[1:]:
    parts=line.split()
    if len(parts)==2 and parts[1]=='wechat':
        pid=int(parts[0]); proc=pathlib.Path('/proc')/str(pid)
        status=(proc/'status').read_text()
        processes.append({'host_pid':pid,'comm':parts[1],
                          'namespace_pids':next((line.split(':',1)[1].strip() for line in status.splitlines() if line.startswith('NSpid:')),None),
                          'start_ticks':(proc/'stat').read_text().rsplit(')',1)[1].split()[19]})
print(json.dumps({'running':state['Running'],'oom_killed':state['OOMKilled'],
                  'wechat_processes':processes,'libcrypto':ctypes.util.find_library('crypto'),
                  'sqlite_version':sqlite3.sqlite_version,'deserialize_available':hasattr(sqlite3.Connection,'deserialize'),
                  'python_modules':{name:importlib.util.find_spec(name) is not None for name in ('cryptography','sqlcipher3','pysqlcipher3','zstandard')},
                  'memory_read':False,'database_rows_read':False}))
