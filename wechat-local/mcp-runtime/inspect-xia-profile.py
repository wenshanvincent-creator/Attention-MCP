"""Open only the uniquely observed search result's contact info; no send."""
exec(open('/opt/wechat-server/search-xia.py',encoding='utf-8').read().split('home=driver.Conversation')[0])
home=driver.Conversation(json.loads((root/'conversations.json').read_text())['filehelper'])
try:
    home.check_scope()
    home.click(369,136)
    time.sleep(0.5)
    raw=home.root.get_image(0,0,1280,800,driver.X.ZPixmap,0xffffffff)
    driver.Image.frombytes('RGB',(1280,800),raw.data,'raw','BGRX').save(root/'xia-profile.png')
finally:
    home.close()
