"""Install the prepared Node MCP update only after the real native-hour gate.

Does not restart WeChat, change tunnel credentials/configuration, or send data.
The original Node entrypoint is retained for rollback. Existing queue/driver,
Attention and Weiwei services are never replaced by this deployment.
"""
import datetime
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path('/opt/wechat-server')
CONTROL = ROOT / 'mcp-state'
STAGE = CONTROL / 'releases' / 'native-0.4.0'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(arguments):
    return subprocess.check_output(arguments, text=True, timeout=30).strip()


def write_json(path, value):
    temporary = path.with_suffix(path.suffix + '.tmp')
    with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as output:
        json.dump(value, output)
    temporary.replace(path)


def atomic_install(source, destination):
    mode = stat.S_IMODE(destination.stat().st_mode) if destination.exists() else 0o600
    temporary = destination.with_suffix(destination.suffix + '.native-stage')
    shutil.copyfile(source, temporary)
    temporary.chmod(mode)
    temporary.replace(destination)


def wait_ready(expected_version):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen('http://127.0.0.1:4321/healthz', timeout=1) as response:
                health = json.load(response)
            if health.get('up') and (expected_version is None or health.get('mcpVersion') == expected_version):
                return
        except (OSError, ValueError):
            pass
        time.sleep(.25)
    raise RuntimeError('MCP readiness was not acknowledged')


def preflight():
    manifest = json.loads((STAGE / 'release-manifest.json').read_text())
    observed = json.loads((CONTROL / 'structured-data' / (manifest['stable_round'] + '.json')).read_text())
    if (observed['status'] != 'observation_complete' or not observed.get('cleanup_complete')
            or observed['errors'] != 0 or not observed['fresh_native_messages_verified']
            or observed['fresh_matching_records'] < 2
            or observed['finished_at'] < observed['expires_at']
            or observed['finished_at'] - observed['started_at'] < 3600
            or time.time() < observed['expires_at']
            or observed['reader_reconnections'] < 1):
        raise RuntimeError('The real native stability gate is not complete')
    for name, expected in manifest['native_source_sha256'].items():
        if digest(ROOT / 'native-data' / name) != expected or digest(CONTROL / 'structured-data/code' / name) != expected:
            raise RuntimeError('Native source differs from the observed and staged version')
    for name, expected in manifest['node_source_sha256'].items():
        if digest(STAGE / name) != expected:
            raise RuntimeError('Staged Node source hash does not match release manifest')
        run(['/usr/local/bin/node', '--check', str(STAGE / name)])
    sys.path.insert(0, str(ROOT / 'native-data'))
    from native_keys import process_identity
    if list(process_identity()) != manifest['expected_wechat_identity']:
        raise RuntimeError('WeChat process identity changed since the stability observation')
    if run(['systemctl', 'is-active', 'wechat-mcp.service']) != 'active':
        raise RuntimeError('Existing MCP is not active; diagnose before deployment')
    pointer = json.loads((CONTROL / 'current-round.json').read_text())['round']
    if not re.fullmatch(r'[a-z0-9-]{1,64}', pointer):
        raise RuntimeError('Unexpected legacy round reference')
    legacy = json.loads((ROOT / 'profile/attention-filehelper' / (pointer + '.json')).read_text())
    if not legacy.get('cleanup_complete'):
        raise RuntimeError('Legacy filehelper listener is still active')
    for path in (CONTROL / 'messages').glob('*.json'):
        job = json.loads(path.read_text())
        if job.get('status') == 'sending':
            raise RuntimeError('A sender is in flight; defer this deployment')
        if job.get('status') == 'pending':
            due = datetime.datetime.fromisoformat(job['intent']['send_at'].replace('Z', '+00:00')).timestamp()
            if due <= time.time() + 30:
                raise RuntimeError('A scheduled message is imminent; defer this deployment')
    return manifest, observed


def main():
    manifest, observed = preflight()
    receipt_path = STAGE / 'deployment.json'
    if receipt_path.exists():
        raise RuntimeError('Deployment receipt already exists; inspect the actual outcome before repeating')
    backup = STAGE / 'backup'
    backup.mkdir(mode=0o700)
    shutil.copy2(ROOT / 'mcp-server.mjs', backup / 'mcp-server.mjs')
    untouched = {name: digest(ROOT / name) for name in ['conversation-tools.mjs', 'message-queue.mjs']}
    qualification = {'version': manifest['version'], 'client_version': '4.1.13.26',
        'source': 'authenticated native SQLite memory snapshots', 'native_source_sha256': manifest['native_source_sha256'],
        'stability': observed, 'group_directory_verified': True, 'incoming_sender_mapping_verified': True,
        'historical_pagination_verified': True, 'durable_consumer_reconnect_and_ack_verified': True,
        'same_text_distinct_identity_verified': True, 'native_unread_index_cross_references_verified': True,
        'native_unread_ui_display_verified': False, 'scope': 'locally cached groups and filehelper; insertion events only',
        'no_plaintext_database_files': True, 'no_keys_written': True}
    receipt = {'status': 'prepared', 'version': manifest['version'], 'services_changed': ['wechat-mcp.service'],
               'wechat_restarted': False, 'new_messages_sent': 0, 'preserved_source_sha256': untouched,
               'previous_entrypoint_sha256': digest(backup / 'mcp-server.mjs')}
    write_json(receipt_path, receipt)
    try:
        write_json(CONTROL / 'native-qualification.json', qualification)
        for name in manifest['node_source_sha256']:
            atomic_install(STAGE / name, ROOT / name)
        subprocess.run(['systemctl', 'restart', 'wechat-mcp.service'], check=True, timeout=30)
        wait_ready(manifest['version'])
        # Requires= may stop this dependent during the MCP restart. Start the
        # existing tunnel after readiness, keeping its config/credentials intact.
        subprocess.run(['systemctl', 'start', 'wechat-tunnel.service'], check=True, timeout=20)
        if run(['systemctl', 'is-active', 'wechat-tunnel.service']) != 'active':
            raise RuntimeError('Existing WeChat tunnel did not become active')
        if any(digest(ROOT / name) != expected for name, expected in untouched.items()):
            raise RuntimeError('An existing send component changed during deployment')
        receipt.update({'status': 'deployed_pending_sdk_and_dot_verification', 'completed_at': time.time()})
        write_json(receipt_path, receipt)
        print(json.dumps(receipt))
    except Exception:
        atomic_install(backup / 'mcp-server.mjs', ROOT / 'mcp-server.mjs')
        subprocess.run(['systemctl', 'restart', 'wechat-mcp.service'], check=True, timeout=30)
        wait_ready(None)
        subprocess.run(['systemctl', 'start', 'wechat-tunnel.service'], check=True, timeout=20)
        receipt.update({'status': 'rolled_back', 'completed_at': time.time()})
        write_json(receipt_path, receipt)
        raise


if __name__ == '__main__':
    main()
