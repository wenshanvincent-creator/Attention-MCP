"""Bounded read-only phase diagnostics after the new-host native probe timed out."""
import json
import socket
import subprocess
from pathlib import Path

print(json.dumps({'phase': 'started'}), flush=True)
prefix = b'aW1wb3J0IGpzb24sc3lzLHNvY2tldCxzcWxpdGUzLHN1YnByb2Nlc3MK'
candidates = []
for entry in Path('/proc').iterdir():
    if not entry.name.isdecimal():
        continue
    try:
        command = (entry / 'cmdline').read_bytes()
        if prefix in command:
            candidates.append({'pid': int(entry.name), 'comm': (entry / 'comm').read_text().strip()})
    except FileNotFoundError:
        pass
print(json.dumps({'old_probe_processes': candidates}), flush=True)
try:
    with socket.create_connection(('127.0.0.1', 22), timeout=3) as stream:
        stream.settimeout(3)
        print(json.dumps({'local_ssh_banner': stream.recv(128).decode().strip()}), flush=True)
except (OSError, UnicodeError) as error:
    print(json.dumps({'local_ssh_error': type(error).__name__}), flush=True)
for phase, arguments in [
    ('vmstat', ['vmstat', '1', '2']),
    ('python_processes', ['ps', '-C', 'python3', '-o', 'pid,stat,etimes,pcpu,rss,wchan:25']),
    ('native_identity', ['/usr/bin/python3', '-u', '-c',
        "import sys,json;sys.path.insert(0,'/opt/wechat-server/native-data');"
        "from native_keys import process_identity,discover;print('identity_start',flush=True);"
        "i=process_identity();print(json.dumps({'identity':i}),flush=True);"
        "print(json.dumps({'active_databases':len(discover(i))}),flush=True)"])
]:
    print(json.dumps({'phase': phase}), flush=True)
    try:
        result = subprocess.run(arguments, capture_output=True, text=True, timeout=8)
        print(result.stdout, flush=True)
        if result.returncode:
            print(result.stderr, flush=True)
        print(json.dumps({'exit_code': result.returncode}), flush=True)
    except subprocess.TimeoutExpired as error:
        print(json.dumps({'timeout': phase, 'partial_stdout': (error.stdout or b'').decode()}), flush=True)
