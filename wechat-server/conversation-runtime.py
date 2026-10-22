"""Conversation discovery for the server WeChat extension. Never sends messages."""
import argparse
import base64
import io
import hashlib
import fcntl
import json
import os
import subprocess
import time
from pathlib import Path

os.environ['DISPLAY'] = ':1'
from Xlib import X, display
from PIL import Image


def run(*args):
    return subprocess.check_output(args, text=True, timeout=5)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['search', 'capture', 'read'])
    parser.add_argument('--name')
    parser.add_argument('--recipient-id')
    args = parser.parse_args()
    identity = json.loads(Path('/config/attention-filehelper/verified-desktop.json').read_text())
    connection = display.Display()
    lock = Path('/config/attention-filehelper/runtime.lock').open('a')
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    try:
        window = connection.create_resource_object('window', identity['window_id'])
        owner = window.get_full_property(connection.intern_atom('_NET_WM_PID'), X.AnyPropertyType)
        root = connection.screen().root
        geo = window.get_geometry()
        pos = root.translate_coords(window, 0, 0)
        if not owner or int(owner.value[0]) != identity['wechat_pid'] or window.get_wm_class() != ('wechat', 'wechat'):
            raise RuntimeError('Verified WeChat process changed')
        if [pos.x, pos.y, geo.width, geo.height] != identity['geometry']:
            raise RuntimeError('Verified window geometry changed')
        def capture(rect):
            x,y,width,height=rect
            raw=root.get_image(pos.x+x,pos.y+y,width,height,X.ZPixmap,0xffffffff)
            return Image.frombytes('RGB',(width,height),raw.data,'raw','BGRX')

        registry = None
        if args.action == 'read':
            registry=json.loads(Path('/config/attention-filehelper/conversations.json').read_text())
            selected=registry[args.recipient_id]
            if selected['kind']!='group':
                raise ValueError('Only enrolled groups may be read')
            args.name=selected['name']
        if args.action in ('search','read'):
            if not args.name or len(args.name) > 100 or '\n' in args.name:
                raise ValueError('A single conversation name is required')
            run('xdotool', 'windowactivate', '--sync', str(window.id))
            run('xdotool', 'mousemove', '--window', str(window.id), '163', '58', 'click', '1')
            run('xdotool', 'key', '--clearmodifiers', 'ctrl+a')
            subprocess.run(['xclip', '-selection', 'clipboard'], input=args.name, text=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=5)
            run('xdotool', 'key', '--clearmodifiers', 'ctrl+v')
            time.sleep(0.8)
        if args.action == 'read':
            template=Image.open(io.BytesIO(base64.b64decode(selected['search_template_png']))).convert('RGB')
            pane=capture((75,80,140,420))
            # Selection/hover changes the row background. The avatar interior and
            # green search-label glyphs identify the enrolled result independently.
            avatar=template.crop((12,5,40,31)).tobytes()
            def label_mask(image):
                return bytes(1 if g-r>20 and g-b>10 else 0 for r,g,b in image.crop((54,0,140,36)).getdata())
            label=label_mask(template)
            matches=[y for y in range(pane.height-template.height+1)
                     if max(abs(a-b) for a,b in zip(pane.crop((12,y+5,40,y+31)).tobytes(),avatar))<=14
                     and sum(a!=b for a,b in zip(label_mask(pane.crop((0,y,140,y+36))),label))<=5]
            if len(matches)!=1:
                raise RuntimeError('No unique enrolled search result; no conversation opened')
            run('xdotool','mousemove','--window',str(window.id),'150',str(80+matches[0]+template.height//2),'click','1')
            time.sleep(0.6)
            title=capture(tuple(selected['title_rect']))
            if hashlib.sha256(title.tobytes()).hexdigest()!=selected['title_hash']:
                raise RuntimeError('Conversation title differs from enrolled identity; no messages returned')
            image=capture((302,32,576,468))
        else:
            image=capture((0,0,geo.width,geo.height))
        output = io.BytesIO()
        image.save(output, format='PNG')
        print(json.dumps({'action':args.action,'sent':False,'recipient_id':args.recipient_id,
                          'observed_at':time.time(),'coverage':'visible viewport only; no complete history or server sync guarantee',
                          'image_png':base64.b64encode(output.getvalue()).decode()}))
    finally:
        connection.close()
        lock.close()


if __name__ == '__main__':
    main()
