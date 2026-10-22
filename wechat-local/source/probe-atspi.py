"""Bounded accessibility discovery: app/window names, structural roles only."""
import json
import os
import subprocess
from pathlib import Path

pid = int(subprocess.check_output(['pgrep', '-xo', 'wechat'], text=True).strip())
for entry in Path(f'/proc/{pid}/environ').read_bytes().split(b'\0'):
    key, _, value = entry.partition(b'=')
    if key in (b'DISPLAY', b'DBUS_SESSION_BUS_ADDRESS', b'XDG_RUNTIME_DIR'):
        os.environ[key.decode()] = value.decode()

import gi
gi.require_version('Atspi', '2.0')
from gi.repository import Atspi, Gio, GLib

bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
bus.call_sync('org.a11y.Bus', '/org/a11y/bus', 'org.freedesktop.DBus.Properties', 'Set',
              GLib.Variant('(ssv)', ('org.a11y.Status', 'ScreenReaderEnabled', GLib.Variant('b', True))),
              None, Gio.DBusCallFlags.NONE, 5000, None)
Atspi.init()
Atspi.set_timeout(1500, 5000)
desktop = Atspi.get_desktop(0)
apps = []
for i in range(desktop.get_child_count()):
    app = desktop.get_child_at_index(i)
    item = {'app': app.get_name(), 'pid': app.get_process_id(), 'windows': app.get_child_count()}
    if item['pid'] == pid:
        item['structure'] = []
        for j in range(min(app.get_child_count(), 8)):
            window = app.get_child_at_index(j)
            entry = {'role': window.get_role_name(), 'window_title': window.get_name(), 'children': window.get_child_count()}
            entry['child_roles'] = [window.get_child_at_index(k).get_role_name() for k in range(min(window.get_child_count(), 40))]
            item['structure'].append(entry)
    apps.append(item)
print(json.dumps({'wechat_pid': pid, 'applications': apps}, ensure_ascii=True))
Atspi.exit()
