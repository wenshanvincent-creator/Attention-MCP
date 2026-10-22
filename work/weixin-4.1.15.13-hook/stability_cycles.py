"""Five bounded read-only attach/detach cycles on the authorized WeChat client."""
import json
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent
result_path = ROOT / 'evidence' / 'stability-cycles.json'
result = {'started_at': time.time(), 'mode': 'read_only', 'cycles': [], 'passed': False}
for number in range(1, 6):
    result['active_cycle'] = number
    result_path.write_text(json.dumps(result, indent=2), encoding='utf-8')
    child = subprocess.Popen([sys.executable, '-X', 'utf8', str(ROOT/'runtime_probe.py'),
        '--agent', 'filehelper_probe.js', '--seconds', '10'],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8')
    try:
        stdout, stderr = child.communicate(timeout=45)
    except subprocess.TimeoutExpired:
        # Do not force-kill a host attached to a real WeChat process.
        result['error'] = 'Host did not finish in 45 seconds; manual graceful recovery required'
        result['host_pid'] = child.pid
        result_path.write_text(json.dumps(result, indent=2), encoding='utf-8')
        raise SystemExit(1)
    records = [json.loads(line) for line in stdout.splitlines() if line.startswith('{')]
    events = [record['event'] for record in records]
    payloads = [event.get('payload', {}) for event in events]
    clean = any(event.get('stage') == 'cleanup_complete' for event in events)
    errors = [event for event in events if event.get('type') == 'error']
    counters = [p['counts'] for p in payloads if p.get('stage') == 'counters']
    cycle = {'number': number, 'exit_code': child.returncode, 'cleanup_complete': clean,
        'script_errors': errors, 'pid': next((e['pid'] for e in events if e.get('stage')=='attaching'), None),
        'native_sends': sum(p.get('stage') == 'native_send_call_returned' for p in payloads),
        'duration_seconds': records[-1]['time']-records[0]['time'] if records else None}
    result['cycles'].append(cycle)
    if child.returncode or not clean or errors or cycle['native_sends']:
        result['error'] = 'Read-only lifecycle cycle failed'
        result['stderr'] = stderr[-1500:]
        result_path.write_text(json.dumps(result, indent=2), encoding='utf-8')
        raise SystemExit(1)
    print(json.dumps(cycle), flush=True)
result['passed'] = True
result['finished_at'] = time.time()
result.pop('active_cycle', None)
result_path.write_text(json.dumps(result, indent=2), encoding='utf-8')
print('Five read-only cycles passed', flush=True)
