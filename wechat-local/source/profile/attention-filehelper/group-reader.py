"""Read-only visual navigation. Never types in the message composer or sends keys there."""
import base64
import fcntl
import hashlib
import importlib.util
import io
import json
import time
import uuid
from pathlib import Path
from PIL import Image, ImageDraw

ROOT=Path('/config/attention-filehelper')
def load_module(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module
driver=load_module('conversation_driver',ROOT/'conversation-driver.py')
overlap=load_module('group_overlap',ROOT/'group-overlap.py')
STORE=ROOT/'group-reader'
STORE.mkdir(exist_ok=True,mode=0o700)
def digest(image): return hashlib.sha256(image.tobytes()).hexdigest()
def png(image):
    out=io.BytesIO(); image.save(out,format='PNG')
    return base64.b64encode(out.getvalue()).decode()
def save(value):
    token=uuid.uuid4().hex
    driver.bounded.save(STORE/f'{token}.json',value)
    return token
def get(token):
    if not isinstance(token,str) or len(token)!=32 or any(c not in '0123456789abcdef' for c in token):
        raise ValueError('Invalid snapshot reference')
    value=json.loads((STORE/f'{token}.json').read_text())
    if value['pid']!=json.loads((ROOT/'verified-desktop.json').read_text())['wechat_pid']:
        raise ValueError('WeChat session changed; list groups again')
    return value
def bands(rows,gap=3):
    out=[]
    for y in rows:
        if out and y-out[-1][-1]<=gap: out[-1].append(y)
        else: out.append([y])
    return [(x[0],x[-1]+1) for x in out]

class Reader(driver.Conversation):
    def __init__(self):
        super().__init__({})
        self.title=None
    def check_window(self):
        super().check_window()
        if self.window.get_attributes().map_state != driver.X.IsViewable:
            raise RuntimeError('WeChat window is hidden; restore it before reading')
    def check_scope(self):
        self.check_window()
        if self.title is not None and digest(self.capture((310,38,740,74)))!=self.title:
            raise RuntimeError('Selected group title changed; refresh the read session')
    def move(self):
        self.run('xdotool','mousemove','--window',str(self.window.id),'500','20')
    def stable_view(self):
        self.move()
        deadline=time.monotonic()+3
        previous=None; equal=0
        while True:
            image=self.capture((302,32,878,500)); current=digest(image)
            equal=equal+1 if current==previous else 0
            if equal>=2: return image
            if time.monotonic()>deadline: raise RuntimeError('Message view is still changing; no stable page captured')
            previous=current; time.sleep(0.15)
    def scroll(self,x,y,direction):
        self.click(x,y,4 if direction=='older' else 5)
        self.click(x,y,4 if direction=='older' else 5)
        self.move(); time.sleep(0.35)
    def catalog(self,source,page):
        self.title=None
        self.click(30,163 if source=='saved' else 110)
        time.sleep(0.3)
        if source=='saved':
            self.run('xdotool','mousemove','--window',str(self.window.id),'170','170','click','--repeat','12','--delay','15','4')
            time.sleep(0.2)
            # Fold-state-independent: switching Contacts retains expansion. The
            # operator-verified arrow pixel distinguishes the two states below.
            header=self.capture((78,145,91,159))
            pixels=header.load()
            dark=[(x,y) for y in range(header.height) for x in range(header.width) if max(pixels[x,y])<160]
            # Right-pointing arrow has a narrow right tip; down arrow has a wide top.
            if dark and max(y for x,y in dark)-min(y for x,y in dark)>max(x for x,y in dark)-min(x for x,y in dark):
                self.click(84,151); time.sleep(0.25)
        else:
            self.run('xdotool','mousemove','--window',str(self.window.id),'170','180','click','--repeat','25','--delay','10','4')
            time.sleep(0.2)
        for _ in range(page):
            self.run('xdotool','mousemove','--window',str(self.window.id),'170','400','click','--repeat','5','--delay','30','5')
            time.sleep(0.25)
        self.move()
        return self.capture((62,80,298,638))
    def verify_group(self):
        # Require the actual group-only “群聊名称” label in the native details panel.
        deadline=time.monotonic()+3
        opening=[{4,5,6,7,8},{2,3,4,5,8,9,10,11},{0,1,12,13}]
        while True:
            title=self.capture((310,51,740,65))
            marker=any(all({y for y in range(14) if max(title.getpixel((x+dx,y)))<150}==expected
                           for dx,expected in enumerate(opening)) for x in range(title.width-3))
            if marker: break
            if time.monotonic()>deadline: raise ValueError('No native group member-count header; no message page returned')
            time.sleep(0.1)
        template=json.loads((ROOT/'group-label-template.json').read_text())
        w,h=template['width'],template['height']
        def find_label():
            panel=self.capture((648,100,700,615)); matches=[]
            for y in range(panel.height-h):
                mask=[int(max(p)<150) for p in panel.crop((0,y,w,y+h)).getdata()]
                if sum(a!=b for a,b in zip(mask,template['mask']))<=4: matches.append(y)
            return matches
        matches=find_label()
        if len(matches)!=1:
            self.click(850,56)
            deadline=time.monotonic()+2
            while True:
                matches=find_label()
                if len(matches)==1 or time.monotonic()>deadline: break
                time.sleep(0.1)
        if len(matches)!=1:
            self.capture((640,80,878,638)).save(STORE/'last-unverified-panel.png')
            raise ValueError('Group-only details label not verified; no message page returned')
        self.click(850,56)
        time.sleep(0.2)
        self.title=digest(self.capture((310,38,740,74)))

    def learn_search(self,name):
        if not isinstance(name,str) or not 1<=len(name)<=100 or '\n' in name:
            raise ValueError('Use the complete group name visible in the directory/title')
        expected=self.title
        self.click(163,58); self.key('ctrl+a'); self.set_clipboard(name); self.key('ctrl+v')
        time.sleep(0.8)
        pane=self.capture((75,80,215,500))
        rows=search_rows(pane)
        if len(rows)!=1: raise ValueError('Group-name search is ambiguous; no read identity learned')
        a,b=rows[0]
        # Search result avatars have a 36px row, with the interior at y+5..31.
        y=80+a-1
        template=self.capture((75,y,215,y+36))
        self.click(150,y+18); time.sleep(0.5)
        deadline=time.monotonic()+2
        while digest(self.capture((310,38,740,74)))!=expected:
            if time.monotonic()>deadline: raise ValueError('Search result differs from selected group')
            time.sleep(0.1)
        return {'name':name,'kind':'group','title_rect':[310,38,430,36],
                'title_hash':expected,'search_template_png':png(template)}

def avatar_rows(image,x0,x1):
    candidates=[]
    for y in range(image.height):
        values=[image.getpixel((x,y)) for x in range(x0,x1)]
        if any(max(v[channel] for v in values)-min(v[channel] for v in values)>40 for channel in range(3)):
            candidates.append(y)
    return [(a,b) for a,b in bands(candidates) if 24<=b-a<=42 and a>2 and b<image.height-2]

def search_rows(image):
    # The results overlay can end above the underlying chat list. Only rows
    # containing WeChat's green highlighted search text belong to the results.
    return [(a,b) for a,b in avatar_rows(image,12,39)
            if sum(g-r>20 and g-b>10 for r,g,b in image.crop((54,a-1,140,a+35)).getdata())>5]

def row_identity(image,a,b,source):
    avatar_x=36 if source=='saved' else 14
    name_x=75 if source=='saved' else 57
    crop=image.crop((name_x,a,215,min(a+18,b)))
    bg=crop.getpixel((crop.width-1,0))
    selected=bg[1]-bg[0]>40
    mask=[int(min(p)>190 if selected else max(p)<180) for p in crop.getdata()]
    return {'avatar':digest(image.crop((avatar_x+3,a+4,avatar_x+23,b-4))),
            'avatar_png':png(image.crop((avatar_x,a,avatar_x+30,a+34))),
            'name_mask':mask,'label_width':crop.width}

def directory_rows(image,source):
    found=avatar_rows(image,36 if source=='saved' else 14,64 if source=='saved' else 43)
    if not found: return []
    step=54 if source=='saved' else 65
    centers=sorted((a+b)//2 for a,b in found)
    origin=centers[0]
    if source=='recent':
        while origin-step>=18: origin-=step
    return [(center-17,center+17) for center in range(origin,image.height-18,step)]

def same_row(a,b):
    if not a.get('avatar_png') or not b.get('avatar_png'):
        return a['avatar']==b['avatar'] and len(a['name_mask'])==len(b['name_mask']) and sum(x!=y for x,y in zip(a['name_mask'],b['name_mask']))<=10
    left=Image.open(io.BytesIO(base64.b64decode(a['avatar_png']))).convert('RGB')
    right=Image.open(io.BytesIO(base64.b64decode(b['avatar_png']))).convert('RGB')
    anchor=left.crop((5,5,25,25)).tobytes()
    avatar_matches=any(max(abs(x-y) for x,y in zip(anchor,right.crop((3+dx,3+dy,23+dx,23+dy)).tobytes()))<=14
                       for dx in range(5) for dy in range(5))
    if not avatar_matches or a['label_width']!=b['label_width']: return False
    width=a['label_width']; height=len(a['name_mask'])//width
    return any(sum(a['name_mask'][y*width+x]!=b['name_mask'][(y+offset)*width+x]
                   for y in range(max(0,-offset),min(height,height-offset)) for x in range(width))<=50
               for offset in range(-2,3))

def group_checkpoint(identity):
    path=STORE/'groups.json'
    groups=json.loads(path.read_text()) if path.exists() else {}
    matches=[key for key,value in groups.items() if same_row(value,identity)]
    if len(matches)>1: raise RuntimeError('Ambiguous saved read identity; refresh group selection')
    if matches: reference=matches[0]
    else:
        reference=uuid.uuid4().hex; groups[reference]=identity
        driver.bounded.save(path,groups)
    checkpoint=STORE/f'checkpoint-{reference}.json'
    previous=json.loads(checkpoint.read_text()) if checkpoint.exists() else {}
    return reference,previous

def catalog_result(d,source,page,unread_only=False):
    if unread_only and source!='recent':
        raise ValueError('Unread markers are available in the recent-conversation view')
    image=d.catalog(source,page)
    rows=directory_rows(image,source)
    if source=='saved':
        arrows=bands([y for y in range(image.height)
                      if any(max(image.getpixel((x,y)))<160 for x in range(16,30))])
        separators=[a for a,b in arrows if b-a>=5 and (page>0 or a>90)]
        if separators: rows=[(a,b) for a,b in rows if b<separators[0]]
    value={'kind':'catalog','source':source,'page':page,'pid':d.pid,'view_hash':digest(image),'rows':[],'created_at':time.time()}
    for a,b in rows:
        badge=image.crop((43,max(0,a-10),58,a+2))
        red=sum(r>200 and g<130 and b<150 for r,g,b in badge.getdata())>3
        value['rows'].append({'y':80+(a+b)//2,'identity':row_identity(image,a,b,source),
                              'unread_badge_observed':red if source=='recent' else None})
    token=save(value)
    public=image.copy()
    if source=='recent':
        draw=ImageDraw.Draw(public)
        for a,b in rows: draw.rectangle((55,a+20,234,b+8),fill=(237,237,237))
    return {'status':'catalog','snapshot_id':token,'source':source,'page':page,
            'rows':[{'row':i,'center_y':v['y']-80,'unread_badge_observed':v['unread_badge_observed']} for i,v in enumerate(value['rows'])
                    if not unread_only or v['unread_badge_observed']],
            'image_png':png(public),'coordinate_space':'returned image',
            'coverage':'saved groups only' if source=='saved' else 'recent conversation candidates; opening must verify group identity',
            'unread_count':'not inferred from pixels; inspect badge in image', 'end_of_list_verified':False}

def message_blocks(image):
    left=avatar_rows(image,10,44); right=avatar_rows(image,511,545)
    markers=sorted([(a,b,'incoming') for a,b in left]+[(a,b,'outgoing') for a,b in right])
    result=[]
    for index,(a,b,side) in enumerate(markers):
        limit=markers[index+1][0] if index+1<len(markers) else image.height
        x0,x1=(57,500) if side=='incoming' else (0,503)
        # Extend a message until a genuine blank line after its avatar. If the
        # viewport clips it, return the page but do not mint an occurrence hash.
        active=[]
        for y in range(a,limit):
            row=[image.getpixel((x,y)) for x in range(x0,x1)]
            if any(max(p)-min(p)>25 or min(p)<245 for p in row): active.append(y)
        # Stickers can contain large transparent gaps after their sender label.
        # Use the whole interval up to the next avatar, trimming only trailing
        # blank rows. A short-gap heuristic would hash only their sender/avatar.
        end=max(b,active[-1]+1 if active else b)
        if end>=image.height-2: continue
        block=image.crop((0,a,image.width,end))
        result.append({'fingerprint':digest(block),'direction':side,'bounds':[0,a,image.width,end],
                       'representation':'visual message block; text/media not OCR-transcribed'})
    return image,result

def read_page(d,state,direction):
    if state.get('fingerprint_version')!=2:
        state={**state,'messages':[],'view_hash':None}
    d.check_scope()
    view=d.stable_view()
    before=view.crop((8,50,568,466))
    if direction!='current':
        if digest(before)!=state['view_hash']:
            raise RuntimeError('Page moved or received new messages; reopen from a fresh catalog snapshot')
        d.scroll(760,290,direction)
        view=d.stable_view()
    image,observed=message_blocks(view.crop((8,50,568,466)))
    same=digest(image)==state.get('view_hash')
    merged=overlap.merge(state.get('messages',[]),observed,direction,same)
    value={**state,'kind':'read','view_hash':digest(image),'messages':merged['messages'],
           'created_at':time.time(),'pid':d.pid,'title_hash':d.title,'fingerprint_version':2}
    cursor=save(value)
    if not merged['ambiguous']:
        driver.bounded.save(STORE/f"checkpoint-{state['group_reference']}.json",value)
    return {'status':'read','cursor':cursor,'image_png':png(view),
            'message_blocks':observed,'new_occurrences':merged['new_messages'],'deduplication':{
                'continuity':merged['continuity'],'overlap':merged['overlap'],'ambiguous':merged['ambiguous'],
                'scope':'visual occurrences in this read chain; ambiguous candidates remain in the page image'},
            'message_block_coordinate_space':'message pane at x=8,y=50,width=560,height=416 within returned image',
            'segmentation_coverage':'recognizable complete avatar/message blocks only; inspect page for omitted or clipped content',
            'page_unchanged':same,'boundary':'no movement observed' if same and direction!='current' else 'not verified',
            'unread_before_open':state.get('unread_before_open'),
            'first_unread_verified':False,'coverage':'locally available visible page; not complete server history',
            'observed_at':time.time(),'group_reference':state['group_reference']}

def main():
    import sys
    request=json.load(sys.stdin)
    registry=json.loads((ROOT/'conversations.json').read_text())
    with (ROOT/'runtime.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        d=Reader(); response=None
        try:
            action=request['action']
            if action=='catalog':
                if request['source'] not in ('saved','recent') or not 0<=request.get('page',0)<=10:
                    raise ValueError('Invalid catalog range')
                response=catalog_result(d,request['source'],request.get('page',0),request.get('unread_only',False))
            elif action=='start':
                identity=registry[request['group_id']]
                if identity['kind']!='group': raise ValueError('Only registered groups may start a read')
                selected=driver.Conversation(identity)
                try: selected.open_selected()
                finally: selected.close()
                d.title=digest(d.capture((310,38,740,74)))
                reference=hashlib.sha256(request['group_id'].encode()).hexdigest()[:32]
                path=STORE/f'checkpoint-{reference}.json'
                previous=json.loads(path.read_text()) if path.exists() else {}
                response=read_page(d,{**previous,'pid':d.pid,'read_identity':{**identity,'title_rect':[310,38,430,36],'title_hash':d.title},
                    'group_reference':reference,'messages':previous.get('messages',[]),'unread_before_open':None},'current')
            elif action=='open':
                snapshot=get(request['snapshot_id'])
                if snapshot['kind']!='catalog': raise ValueError('Expected catalog snapshot')
                row=snapshot['rows'][request['row']]
                image=d.catalog(snapshot['source'],snapshot['page'])
                matches=[80+(a+b)//2 for a,b in directory_rows(image,snapshot['source'])
                         if same_row(row_identity(image,a,b,snapshot['source']),row['identity'])]
                if len(matches)!=1:
                    raise ValueError('No unique selected row in current catalog; list again')
                d.click(170,matches[0]); time.sleep(0.35)
                if snapshot['source']=='saved':
                    d.click(587,314); time.sleep(0.4)
                d.verify_group()
                reference,previous=group_checkpoint(row['identity'])
                selected=d.learn_search(request['group_name']) if request.get('group_name') else previous.get('read_identity')
                response=read_page(d,{**previous,'pid':d.pid,'source_snapshot':snapshot,'selected_row':request['row'],
                    'group_reference':reference,'messages':previous.get('messages',[]),
                    'read_identity':selected,
                    'unread_before_open':row['unread_badge_observed']},'current')
            elif action=='page':
                state=get(request['cursor'])
                if state['kind']!='read': raise ValueError('Expected read cursor')
                if request['direction'] not in ('older','newer','current'): raise ValueError('Invalid direction')
                if state.get('read_identity'):
                    selected=driver.Conversation(state['read_identity'])
                    try: selected.open_selected()
                    finally: selected.close()
                    d.title=digest(d.capture((310,38,740,74)))
                else:
                    # Reopen by the verified row image, never by an old numeric index.
                    source=state['source_snapshot']
                    image=d.catalog(source['source'],source['page'])
                    row=source['rows'][state['selected_row']]
                    matches=[]
                    for a,b in directory_rows(image,source['source']):
                        if same_row(row_identity(image,a,b,source['source']),row['identity']): matches.append(80+(a+b)//2)
                    if len(matches)!=1: raise RuntimeError('Selected group row changed; refresh catalog')
                    d.click(170,matches[0]); time.sleep(0.35)
                    if source['source']=='saved': d.click(587,314); time.sleep(0.35)
                    d.verify_group()
                if d.title!=state['title_hash']: raise RuntimeError('Group identity changed; refresh catalog')
                if request.get('group_name') and not state.get('read_identity'):
                    state['read_identity']=d.learn_search(request['group_name'])
                response=read_page(d,state,request['direction'])
            else: raise ValueError('Unsupported read action')
        except Exception as error:
            response={'status':'failed','error':str(error),'sent_messages':0}
        finally:
            d.close()
            home=None
            try:
                home=driver.Conversation(registry['filehelper'])
                try: home.open_selected()
                except RuntimeError as error:
                    if str(error)!='Enrolled conversation title changed': raise
                    deadline=time.monotonic()+2
                    while True:
                        try: home.check_scope(); break
                        except RuntimeError:
                            if time.monotonic()>deadline: raise
                            time.sleep(0.1)
            except Exception as error:
                if response is not None: response['cleanup_error']=str(error)
            finally:
                if home: home.close()
            print(json.dumps(response))

if __name__=='__main__': main()
