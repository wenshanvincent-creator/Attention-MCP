"""Local overlay for the observed missing outgoing copy-menu failure.

Keep frozen source intact and preserve exact menu/process/title checks. This is
a bounded asynchronous menu wait, never another click or send attempt.
"""
from pathlib import Path
import ast

root=Path(__file__).resolve().parent
source=(root/'source/filehelper-runtime.py').read_text(encoding='utf-8')
old="""        menus = []
        for _ in range(10):
"""
new="""        menus = []
        menu_started = time.monotonic()
        menu_deadline = menu_started + 3
        while time.monotonic() < menu_deadline:
"""
if source.count(old)!=1:
    raise RuntimeError('Frozen menu wait changed; review instead of guessing')
source=source.replace(old,new)
old="""        if len(menus) != 1:
            self.key('Escape')
            raise RuntimeError('No unique verified text copy menu')
"""
new="""        if len(menus) != 1:
            # With no popup, Escape can hide the main WeChat window.
            if menus:
                self.key('Escape')
            waited = round(time.monotonic() - menu_started, 3)
            raise RuntimeError(f'No unique verified text copy menu: {len(menus)} candidates after {waited}s')
"""
if source.count(old)!=1:
    raise RuntimeError('Frozen menu failure path changed; review required')
source=source.replace(old,new)
ast.parse(source)
target=root/'desktop-runtime'
target.mkdir(exist_ok=True)
(target/'filehelper-runtime.py').write_text(source,encoding='utf-8',newline='\n')
driver=(root/'source/conversation-driver.py').read_text(encoding='utf-8')
old="'/opt/attention-filehelper/filehelper-runtime.py'"
if driver.count(old)!=1:
    raise RuntimeError('Frozen driver runtime import changed')
driver=driver.replace(old,"'/config/attention-filehelper/filehelper-runtime.local.py'")
ast.parse(driver)
(target/'conversation-driver.py').write_text(driver,encoding='utf-8',newline='\n')
print('Local menu-wait overlay generated; original verification guards unchanged; no input or send')
