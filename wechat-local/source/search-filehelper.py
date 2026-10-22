"""Search only the approved filehelper; never send or open a search result."""
import os
import subprocess

os.environ['DISPLAY'] = ':1'
def run(*args):
    return subprocess.check_output(args, text=True, timeout=10).strip()

ids = run('xdotool', 'search', '--onlyvisible', '--class', '^wechat$').splitlines()
candidates = []
for wid in ids:
    props = run('xprop', '-id', wid, 'WM_NAME', 'WM_CLASS')
    geom = dict(line.split('=', 1) for line in run('xdotool', 'getwindowgeometry', '--shell', wid).splitlines())
    if '"微信"' in props and int(geom['WIDTH']) >= 600 and int(geom['HEIGHT']) >= 400:
        candidates.append((wid, geom))
if len(candidates) != 1:
    raise RuntimeError('No unique WeChat main window')
wid, geom = candidates[0]
run('xdotool', 'windowactivate', '--sync', wid)
# This search control was visually verified for Linux 4.1.13.26.
run('xdotool', 'mousemove', '--window', wid, '163', '58', 'click', '1')
run('xdotool', 'key', '--clearmodifiers', 'ctrl+a')
subprocess.run(['xclip', '-selection', 'clipboard'], input='文件传输助手', text=True,
               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=5)
run('xdotool', 'key', '--clearmodifiers', 'ctrl+v')
print('Searched approved filehelper only; no Return key, no message sent.')
