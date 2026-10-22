"""Inspect Linux desktop IPC capabilities without reading chat content."""
import json
import os
import subprocess
from pathlib import Path

pid = subprocess.check_output(['pgrep', '-xo', 'wechat'], text=True).strip()
raw = Path(f'/proc/{pid}/environ').read_bytes().split(b'\0')
env = dict(os.environ)
allowed = {'DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'QT_ACCESSIBILITY', 'QT_LINUX_ACCESSIBILITY_ALWAYS_ON'}
selected = {}
for entry in raw:
    key, _, value = entry.partition(b'=')
    name = key.decode(errors='replace')
    if name in allowed:
        selected[name] = value.decode(errors='replace')
        env[name] = selected[name]
print(json.dumps({'pid': int(pid), 'desktop_environment': selected}))
for command in [
    ['gdbus', 'call', '--session', '--dest', 'org.a11y.Bus', '--object-path', '/org/a11y/bus', '--method', 'org.a11y.Bus.GetAddress'],
    ['/usr/bin/python3', '-c', 'import gi; gi.require_version("Atspi", "2.0"); from gi.repository import Atspi; print("Atspi available")'],
]:
    result = subprocess.run(command, env=env, text=True, capture_output=True, timeout=10)
    print(json.dumps({'command': command, 'exit_code': result.returncode, 'stdout': result.stdout[:1500], 'stderr': result.stderr[:1000]}))
