"""Staged text-send driver. Only operator-enrolled identities, one durable claim.

Not exposed by the live MCP until real recipient and scheduled-send tests pass.
Request JSON is read from stdin; message contents are not command-line arguments.
"""
import base64
import fcntl
import hashlib
import importlib.util
import io
import json
import os
import re
import sys
import time
from pathlib import Path

os.environ['DISPLAY'] = ':1'
from Xlib import X, display
from PIL import Image

ROOT = Path('/config/attention-filehelper')
class DeliveryExpired(Exception):
    pass

spec = importlib.util.spec_from_file_location('bounded', '/config/attention-filehelper/filehelper-runtime.local.py')
bounded = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bounded)


class Conversation(bounded.Desktop):
    def __init__(self, selected):
        self.selected = selected
        identity = json.loads((ROOT/'verified-desktop.json').read_text())
        self.pid = identity['wechat_pid']
        self.connection = display.Display()
        self.root = self.connection.screen().root
        self.window = self.connection.create_resource_object('window', identity['window_id'])
        self.check_window()

    def check_window(self):
        geom = self.window.get_geometry()
        pos = self.root.translate_coords(self.window, 0, 0)
        owner = self.window.get_full_property(self.connection.intern_atom('_NET_WM_PID'), X.AnyPropertyType)
        if not owner or int(owner.value[0]) != self.pid or self.window.get_wm_class() != ('wechat', 'wechat'):
            raise RuntimeError('Verified WeChat process changed')
        if (pos.x,pos.y,geom.width,geom.height) != (200,80,880,640):
            raise RuntimeError('Verified window geometry changed')

    def check_scope(self):
        self.check_window()
        x,y,width,height=self.selected['title_rect']
        if hashlib.sha256(self.capture((x,y,x+width,y+height)).tobytes()).hexdigest()!=self.selected['title_hash']:
            raise RuntimeError('Enrolled conversation title changed')

    def open_selected(self):
        self.check_window()
        self.run('xdotool','windowactivate','--sync',str(self.window.id))
        self.run('xdotool','mousemove','--window',str(self.window.id),'163','58','click','1')
        self.run('xdotool','key','--clearmodifiers','ctrl+a')
        self.set_clipboard(self.selected['name'])
        self.run('xdotool','key','--clearmodifiers','ctrl+v')
        time.sleep(0.8)
        template=Image.open(io.BytesIO(base64.b64decode(self.selected['search_template_png']))).convert('RGB')
        pane=self.capture((75,80,215,500))
        avatar=template.crop((12,5,40,31)).tobytes()
        def label_mask(image):
            return bytes(g-r>20 and g-b>10 for r,g,b in image.crop((54,0,140,36)).getdata())
        label=label_mask(template)
        matches=[y for y in range(pane.height-35)
                 if max(abs(a-b) for a,b in zip(pane.crop((12,y+5,40,y+31)).tobytes(),avatar))<=14
                 and sum(a!=b for a,b in zip(label_mask(pane.crop((0,y,140,y+36))),label))<=5]
        if len(matches)!=1:
            raise RuntimeError('No unique enrolled search result; no conversation opened')
        self.run('xdotool','mousemove','--window',str(self.window.id),'150',str(80+matches[0]+18),'click','1')
        time.sleep(0.5)
        self.check_scope()

    def prepare(self, text):
        self.check_scope()
        self.click(550,550)
        token=f'__attention_empty_{time.monotonic_ns()}__'
        self.set_clipboard(token)
        self.key('ctrl+a','ctrl+c')
        time.sleep(0.2)
        if self.clipboard() not in (token,''):
            raise RuntimeError('Input contains a draft; not replacing it')
        self.set_clipboard(text)
        self.key('ctrl+v')
        time.sleep(0.3)
        self.set_clipboard(token)
        self.key('ctrl+a','ctrl+c')
        time.sleep(0.2)
        if self.clipboard()!=text:
            raise RuntimeError('Message input readback differs from requested text')
        self.key('Right')

    def latest_bubble(self):
        # Reuse the validated detector, permitting longer outgoing text rectangles.
        self.check_scope()
        pane=self.capture(bounded.PANE)
        pixels=pane.load()
        bands=[]
        band=None
        for y in range(pane.height):
            xs=[x for x in range(pane.width)
                if 65<pixels[x,y][0]<200 and pixels[x,y][1]>180
                and pixels[x,y][2]<180 and pixels[x,y][1]-pixels[x,y][0]>30]
            if len(xs)>=20:
                band=([min(xs),y,max(xs)+1,y+1] if band is None else
                      [min(band[0],min(xs)),band[1],max(band[2],max(xs)+1),y+1])
            elif band is not None:
                if band[3]-band[1]>=16:
                    bands.append(band)
                band=None
        if band is not None and band[3]-band[1]>=16:
            bands.append(band)
        if not bands:
            return None
        bounds=bands[-1]
        if bounds[2]<490:
            return None
        return {'bounds':bounds,'hash':hashlib.sha256(pane.crop(bounds).tobytes()).hexdigest()}


def main():
    request=json.load(sys.stdin)
    action=request['action']
    registry=json.loads((ROOT/'conversations.json').read_text())
    selected=registry[request['recipient_id']]
    if action not in ('read','prepare','send'):
        raise ValueError('Unsupported action')
    if action=='read' and selected['kind']!='group':
        raise ValueError('Read is limited to enrolled groups')
    if action in ('prepare','send') and selected['kind'] not in ('friend','filehelper'):
        raise ValueError('Sending is limited to enrolled friends')
    if action in ('prepare','send'):
        text=request['text']
        if not isinstance(text,str) or not 1<=len(text)<=2000 or not text.strip():
            raise ValueError('Text must contain 1..2000 characters')
        operation=request['operation_id']
        if not re.fullmatch(r'[a-z0-9-]{8,64}',operation):
            raise ValueError('Invalid operation_id')
    with (ROOT/'runtime.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        desktop=Conversation(selected)
        claimed=False
        response=None
        try:
            if action=='send':
                existing=ROOT/'send-claims'/f'{operation}.json'
                if existing.exists():
                    old=json.loads(existing.read_text())
                    if old['recipient_id']!=request['recipient_id'] or old['text_sha256']!=hashlib.sha256(text.encode()).hexdigest():
                        raise ValueError('Operation ID belongs to another send claim')
                    response=old.get('receipt',{'status':'uncertain','error':'Existing send claim; check conversation, do not resend'})
                    return
            desktop.open_selected()
            if action=='read':
                image=desktop.capture((302,32,878,500))
                output=io.BytesIO(); image.save(output,format='PNG')
                response={'status':'read','recipient_id':request['recipient_id'],
                    'observed_at':time.time(),'coverage':'visible viewport only; not full history',
                    'image_png':base64.b64encode(output.getvalue()).decode()}
                return
            before=desktop.latest_bubble()
            desktop.prepare(text)
            if action=='prepare':
                # Prepare verifies the draft, then clears exactly that draft without Return.
                desktop.key('ctrl+a','BackSpace')
                response={'status':'prepared_not_sent','recipient_id':request['recipient_id']}
                return
            desktop.check_scope()
            def check_deadline():
                if time.time()*1000>request['not_after_ms']:
                    raise DeliveryExpired('Delivery window expired before Return; not sent')
            check_deadline()
            claims=ROOT/'send-claims'; claims.mkdir(mode=0o700,exist_ok=True)
            path=claims/f'{operation}.json'
            with path.open('x',encoding='utf-8') as claim:
                json.dump({'operation_id':operation,'recipient_id':request['recipient_id'],
                           'text_sha256':hashlib.sha256(text.encode()).hexdigest(),'claimed_at':time.time()},claim)
                claim.flush(); os.fsync(claim.fileno())
            descriptor=os.open(claims,os.O_DIRECTORY)
            try: os.fsync(descriptor)
            finally: os.close(descriptor)
            claimed=True
            check_deadline()
            desktop.key('Return')
            deadline=time.monotonic()+6
            while time.monotonic()<deadline:
                after=desktop.latest_bubble()
                if after and (before is None or after['hash']!=before['hash']):
                    if desktop.copy_bubble(after)==text:
                        receipt={'status':'sent','recipient_id':request['recipient_id'],'visible_in_conversation':True,
                                 'observed_at':time.time(),'bubble_hash':after['hash'],'recipient_read':None}
                        bounded.save(path,{**json.loads(path.read_text()),'receipt':receipt})
                        response=receipt; return
                    raise RuntimeError('Newest outgoing message differs from requested text')
                time.sleep(0.2)
            raise RuntimeError('No distinct matching outgoing bubble observed; do not resend')
        except DeliveryExpired as error:
            response={'status':'expired','error':str(error),'send_attempted':False}
        except Exception as error:
            response={'status':'uncertain' if claimed else 'failed',
                      'send_claimed':claimed,'error':str(error)}
        finally:
            desktop.close()
            # The existing four MCP tools retain their verified filehelper view.
            # Restoration failure cannot turn an already verified send into a failed send.
            if request['recipient_id']!='filehelper':
                home=None
                try:
                    home=Conversation(registry['filehelper'])
                    home.open_selected()
                except Exception as error:
                    if response is not None:
                        response['cleanup_error']=str(error)
                finally:
                    if home is not None:
                        home.close()
            if response is not None:
                print(json.dumps(response))


if __name__=='__main__':
    main()
