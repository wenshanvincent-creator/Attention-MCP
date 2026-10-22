"""Build the local-only MCP source overlay; never execute a historical send test."""
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
source = ROOT / 'source'
target = ROOT / 'mcp-runtime'
target.mkdir(exist_ok=True)
for mountpoint in ('profile', 'mcp-state'):
    (target / mountpoint).mkdir(exist_ok=True)
for name in ('mcp-server.mjs', 'conversation-tools.mjs', 'message-queue.mjs',
             'native-tools.mjs', 'health-desktop.py'):
    shutil.copyfile(source / name, target / name)
shutil.copyfile(ROOT/'native-account-health.py',target/'native-account-health.py')
shutil.copytree(ROOT / 'native-runtime', target / 'native-data', dirs_exist_ok=True)

def replace_once(text, old, new):
    if text.count(old) != 1:
        raise RuntimeError('Frozen source layout changed; review local adaptation')
    return text.replace(old, new)

main = target / 'mcp-server.mjs'
text = main.read_text(encoding='utf-8')
start = text.index('async function docker(args) {')
end = text.index('\nasync function desktopHealth()', start)
text = text[:start] + '''async function desktopExec(args) {
  const result = await exec('/usr/bin/setpriv',[
    '--reuid=1000','--regid=1000','--init-groups',...args
  ],{timeout:15000,maxBuffer:128*1024,env:{...process.env,HOME:'/config',DISPLAY:':1'}});
  return result.stdout.trim();
}
''' + text[end:]
text = replace_once(text, "docker(['exec','-u','abc',container,'/lsiopy/bin/python3','-c',script])",
                    "desktopExec(['/lsiopy/bin/python3','-c',script])")
text = replace_once(text, "docker(['exec','-u','abc',container,'/lsiopy/bin/python3','-c',launch,round,String(duration_seconds),String(max_replies)])",
                    "desktopExec(['/lsiopy/bin/python3','-c',launch,round,String(duration_seconds),String(max_replies)])")
text = replace_once(text, "'/opt/attention/package.json'", "'/runtime/package.json'")
text = replace_once(text, "const mcpVersion = '0.4.0';", "const mcpVersion = '0.4.3-local';")
text=replace_once(text,'async function currentRound() {', '''async function accountHealth() {
  const execution=await exec('/lsiopy/bin/python3',[`${root}/native-account-health.py`],{timeout:10000,maxBuffer:8192});
  return JSON.parse(execution.stdout);
}
async function currentRound() {''')
text=replace_once(text,'const [desktop,round,qualification,nativeQualification] = await Promise.all([',
                  'const [desktop,round,qualification,nativeQualification,nativeAccount] = await Promise.all([')
text=replace_once(text,"    readJson(`${control}/native-qualification.json`)\n", "    readJson(`${control}/native-qualification.json`),accountHealth()\n")
text=replace_once(text,'mcpVersion,backend:', 'mcpVersion,nativeAccount,backend:')
text=replace_once(text,'先查wechat_status，其中desktop.ready', '先查wechat_status；nativeAccount.ready=false时暂停所有群和联系人读取，按nativeAccount.next_action处理，不要逐群重复调用；其中desktop.ready')
text = replace_once(text, '读取群时优先wechat_native_list_groups', '查找好友使用wechat_native_list_contacts，query匹配昵称、备注、微信号或原生ID，按next_cursor分页；目录不授予私聊读取或发送权限。只有send_enrolled=true才可使用对应send_recipient_id发送，且仍需用户明确原文。读取群时优先wechat_native_list_groups')
text = replace_once(text, "constraints:'Native reads", "constraints:'Local Windows Docker Desktop deployment: the PC must remain powered on and awake. Native reads")
text = replace_once(text, "instructions:'服务器微信原生数据读取", "instructions:'这是Vincent本机Docker内的Linux微信，电脑需要保持开机且不睡眠。关机或睡眠时接口离线，定时任务不能准时执行；恢复后仍遵守原10分钟过期窗口，旧过期提醒不补发。微信原生数据读取")
text = replace_once(text, "http.listen(4321,'127.0.0.1'", "http.listen(4321,'0.0.0.0'")
text = replace_once(text, 'WeChat MCP ready on loopback port 4321', 'Local WeChat MCP ready on container port 4321; host binding is loopback only')
text = text.replace("const container = 'attention-wechat-server-desktop-1';\n", '')
main.write_text(text, encoding='utf-8', newline='\n')

driver = target / 'conversation-tools.mjs'
text = driver.read_text(encoding='utf-8')
text = replace_once(text,
    "spawn('/usr/bin/docker',['exec','-i','-u','abc','attention-wechat-server-desktop-1',\n        '/lsiopy/bin/python3','/config/attention-filehelper/conversation-driver.py'],{stdio:['pipe','pipe','pipe']})",
    "spawn('/usr/bin/setpriv',['--reuid=1000','--regid=1000','--init-groups',\n        '/lsiopy/bin/python3','/config/attention-filehelper/conversation-driver.py'],\n        {stdio:['pipe','pipe','pipe'],env:{...process.env,HOME:'/config',DISPLAY:':1'}})")
driver.write_text(text, encoding='utf-8', newline='\n')
native = target / 'native-tools.mjs'
text=replace_once(native.read_text(encoding='utf-8'), "exec('/usr/bin/python3'", "exec('/lsiopy/bin/python3'")
text=replace_once(text,"    mcp.registerTool('wechat_native_list_groups', {",'''    mcp.registerTool('wechat_native_list_contacts', {
      description:'从原生数据库按昵称、备注、微信号或原生ID搜索本机缓存的普通联系人候选，返回稳定contact_id和分页游标；保留原生分类标志，不保证完整通讯录或当前好友关系。send_enrolled及send_recipient_id仅表示已核对的发送登记，目录不授予私聊读取或新增发送权限。相同姓名按contact_id区分，不按名字猜测发送。',
      inputSchema:z.object({query:z.string().max(100).default(''),limit,cursor}),annotations:read,
    },result(input=>call('contacts',input)));
    mcp.registerTool('wechat_native_list_groups', {''')
native.write_text(text,encoding='utf-8',newline='\n')
health=target/'health-desktop.py'
text=health.read_text(encoding='utf-8').replace('from Xlib import X, display','from Xlib import X, display, error')
text=replace_once(text,'except Exception as error:', '''except error.BadWindow:
    print(json.dumps({'ready':False,'reason':'Verified chat window no longer exists; check nativeAccount and login status, then rebind the current owned window','state':'window_binding_expired'}))
except Exception as error:''')
health.write_text(text,encoding='utf-8',newline='\n')
print('Local MCP source staged; no Docker socket, no listener or scheduler started')
