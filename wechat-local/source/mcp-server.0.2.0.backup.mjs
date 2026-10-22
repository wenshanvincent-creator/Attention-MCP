import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(process.env.WECHAT_MCP_SDK_PACKAGE ?? '/opt/attention/package.json');
const { McpServer, createMcpHandler } = require('@modelcontextprotocol/server');
const { toNodeHandler } = require('@modelcontextprotocol/node');
const { z } = require('zod');
const exec = promisify(execFile);
const root = '/opt/wechat-server';
const data = `${root}/profile/attention-filehelper`;
const control = `${root}/mcp-state`;
const container = 'attention-wechat-server-desktop-1';
const pointer = `${control}/current-round.json`;
let changingRound = false;

async function readJson(path) { return JSON.parse(await readFile(path,'utf8')); }
async function docker(args) {
  const result = await exec('/usr/bin/docker',args,{timeout:15000,maxBuffer:128*1024});
  return result.stdout.trim();
}
async function desktopHealth() {
  const script = await readFile(`${root}/health-desktop.py`,'utf8');
  return JSON.parse(await docker(['exec','-u','abc',container,'/lsiopy/bin/python3','-c',script]));
}
async function currentRound() {
  const { round } = await readJson(pointer);
  if (!/^[a-z0-9-]{1,64}$/.test(round)) throw new Error('Invalid stored round name');
  return readJson(`${data}/${round}.json`);
}
function active(round) {
  return !round.cleanup_complete && !['observation_expired','stopped_by_command','stopped_on_error','send_uncertain'].includes(round.status);
}
async function status() {
  const [desktop,round,qualification] = await Promise.all([
    desktopHealth(),currentRound(),readJson(`${control}/qualification.json`)
  ]);
  const heartbeatAge = round.last_heartbeat ? Math.round(Date.now()/1000-round.last_heartbeat) : null;
  return {
    backend:'linux_x11_clipboard',clientVersion:'4.1.13.26',desktop,
    automaticReplyActive:active(round) && heartbeatAge !== null && heartbeatAge < 90,
    round:{name:round.round,status:round.status,receivedTriggers:round.received_triggers,
      sendAttempts:round.send_attempts,verifiedReplies:round.verified_replies,errors:round.errors,
      maxReplies:round.max_replies,heartbeatAgeSeconds:heartbeatAge,cleanupComplete:round.cleanup_complete ?? false},
    validation:qualification,
    capabilities:{filehelperTest:true,classGroupReading:false,friendMessaging:false,scheduling:false,unattendedRelogin:false},
    constraints:'Only newly received exact filehelper 测试→收到, at most five replies per explicitly requested bounded test. Login may require phone confirmation. No arbitrary contacts, group reading, or message scheduling.'
  };
}
async function begin({operation_id,max_replies,duration_seconds}) {
  if (changingRound) throw new Error('Another test control request is in progress');
  changingRound = true;
  try {
    const round = `mcp-${operation_id}`;
    const path = `${data}/${round}.json`;
    try { return {reused:true,round:await readJson(path)}; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const previous = await currentRound();
    if (active(previous)) throw new Error('Current round has not completed cleanup; no new listener started');
    const health = await desktopHealth();
    if (!health.ready) throw new Error(health.reason);
    // These arguments are bounded by the MCP input schema and checked again by the runtime.
    const launch = `import subprocess,sys\nfrom pathlib import Path\nr=sys.argv[1]\np=Path('/config/attention-filehelper')\n(p/'stop-runtime').unlink(missing_ok=True)\nout=(p/(r+'-console.log')).open('ab')\nworker=subprocess.Popen(['/lsiopy/bin/python3','/opt/attention-filehelper/filehelper-runtime.py','run','--round',r,'--seconds',sys.argv[2],'--max-replies',sys.argv[3]],stdin=subprocess.DEVNULL,stdout=out,stderr=subprocess.STDOUT,start_new_session=True)\nprint(worker.pid)`;
    await docker(['exec','-u','abc',container,'/lsiopy/bin/python3','-c',launch,round,String(duration_seconds),String(max_replies)]);
    for (let i=0;i<40;i++) {
      let state;
      try { state = await readJson(path); }
      catch(error) { if (error.code !== 'ENOENT') throw error; }
      if (state) {
        await writeFile(pointer,JSON.stringify({round}));
        if (state.status !== 'armed') throw new Error(`Listener is ${state.status}; inspect status before retrying`);
        return {armed:true,round:state};
      }
      await delay(250);
    }
    throw new Error('Listener acknowledgement timed out; outcome unknown. Do not create a new operation ID to retry.');
  } finally { changingRound=false; }
}
async function stop() {
  if (changingRound) throw new Error('Another test control request is in progress');
  changingRound=true;
  try {
    const before = await currentRound();
    if (before.cleanup_complete) return {alreadyStopped:true,round:before};
    await writeFile(`${data}/stop-runtime`,'stop\n');
    for (let i=0;i<40;i++) {
      const round=await currentRound();
      if (round.cleanup_complete) return {stopped:true,round};
      await delay(250);
    }
    throw new Error('Cleanup acknowledgement timed out; do not force-kill or restart the listener.');
  } finally {changingRound=false;}
}
function result(action) {
  return async input => {
    try {
      const value=await action(input);
      return {content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
    } catch(error) { return {content:[{type:'text',text:error.message}],isError:true}; }
  };
}
function server() {
  const mcp=new McpServer({name:'attention-wechat-filehelper',version:'0.2.0'}, {
    instructions:'服务器微信受限验证连接。仅开放文件传输助手精确 测试→收到，每轮最多五条。先查wechat_status。只有Vincent当前明确要求测试时才调用wechat_arm_filehelper_test；operation_id必须在同一次操作重试时保持一致。工具错误/发送不确定时停止，不盲目重试，不声称没有消息。群聊读取、好友发信、定时发送均未开放；不得扩展联系人或群权限。手机确认登录可能仍然需要用户。'
  });
  const read={readOnlyHint:true,destructiveHint:false,openWorldHint:false};
  mcp.registerTool('wechat_status',{description:'读取服务器微信就绪状态、当前测试计数和已验证范围；不会操作窗口或发送消息。',inputSchema:z.object({}),annotations:read},result(status));
  mcp.registerTool('wechat_test_events',{description:'读取当前文件传输助手测试轮次的验证事件，不是群聊或好友消息记录。',inputSchema:z.object({limit:z.number().int().min(1).max(30).default(10)}),annotations:read},result(async({limit})=>{
    const round=await currentRound();
    const lines=(await readFile(`${data}/${round.round}.jsonl`,'utf8')).split('\n').filter(Boolean);
    return {round:round.round,events:lines.map(line=>JSON.parse(line)).filter(e=>['trigger','send_attempting','reply_visually_verified','error','cleanup_complete'].includes(e.event)).slice(-limit).map(e=>({time:new Date(e.time*1000).toISOString(),event:e.event,index:e.index,error:e.error}))};
  }));
  mcp.registerTool('wechat_arm_filehelper_test',{
    description:'仅在用户当前明确要求时开启新 测试→收到 有界监听，不立即发送。operation_id为本次操作的稳定小写标识，重试必须复用，不能用新ID绕过不确定结果。最多五条、最长15分钟。',
    inputSchema:z.object({operation_id:z.string().min(8).max(50).regex(/^[a-z0-9-]+$/),max_replies:z.number().int().min(1).max(5).default(5),duration_seconds:z.number().int().min(60).max(900).default(900)}),
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:true}
  },result(begin));
  mcp.registerTool('wechat_stop_test',{description:'请求正常停止当前有界监听，等待cleanup完成；不退出微信、不强杀。',inputSchema:z.object({}),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false}},result(stop));
  return mcp;
}
await mkdir(control,{recursive:true,mode:0o700});
const mcp=createMcpHandler(server);
const handler=toNodeHandler(mcp);
const http=createServer(async(req,res)=>{
  if(req.url==='/healthz'){res.writeHead(200,{'Content-Type':'application/json'});res.end('{"service":"attention-wechat-filehelper","up":true}');return;}
  if(req.url==='/mcp'){await handler(req,res);return;}
  res.writeHead(404);res.end();
});
http.listen(4321,'127.0.0.1',()=>console.log('WeChat MCP ready on loopback port 4321'));
process.on('SIGTERM',()=>http.close(()=>mcp.close()));
