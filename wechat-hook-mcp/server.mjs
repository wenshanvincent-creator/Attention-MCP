import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

// Reuse the workspace's already installed MCP SDK; no packages are downloaded.
const require = createRequire(new URL('../attention-agent/package.json', import.meta.url));
const { McpServer, createMcpHandler } = require('@modelcontextprotocol/server');
const { toNodeHandler } = require('@modelcontextprotocol/node');
const { z } = require('zod');
const caseRoot = new URL('../work/weixin-4.1.15.13-hook/', import.meta.url);
const logPath = new URL('evidence/filehelper_probe.jsonl', caseRoot);
const commandPath = new URL('probe.command', caseRoot);
let commandBusy = false;

export async function view() {
  const text = await readFile(logPath, 'utf8');
  const lines = text.split('\n');
  lines.pop(); // A concurrent append may leave an incomplete final record.
  const records = lines.filter(Boolean).map(line => JSON.parse(line));
  const start = records.findLastIndex(r => r.event.stage === 'attaching');
  if (start < 0) throw new Error('No Hook session has been recorded');
  const current = records.slice(start);
  const heartbeat = current.findLast(r => r.event.payload?.stage === 'counters');
  const status = current.findLast(r => r.event.stage === 'control_result' && r.event.command === 'status');
  const ended = current.some(r => ['detached', 'cleanup_complete'].includes(r.event.stage));
  const age = heartbeat ? Date.now()/1000 - heartbeat.time : null;
  const pid = current[0].event.pid;
  let processExists;
  try { process.kill(pid, 0); processExists = true; } catch { processExists = false; }
  const counters = heartbeat?.event.payload.counts ?? null;
  const errors = current.filter(r => r.event.type === 'error' || /error|exception|failed/.test(r.event.payload?.stage ?? ''));
  const events = current.filter(r => ['filehelper_test_received', 'filehelper_reply_cgi_built'].includes(r.event.payload?.stage));
  const plan = JSON.parse(await readFile(new URL('stability-plan.json', caseRoot), 'utf8'));
  return { current, events, publicStatus: {
    clientVersion: '4.1.15.13', mode: 'filehelper_validation_only',
    hookActive: !ended && processExists && age !== null && age < 90,
    heartbeatAgeSeconds: age === null ? null : Math.round(age),
    observedSeconds: Math.floor((heartbeat?.time ?? current[0].time)-current[0].time),
    processExists, counters, errors: errors.length,
    automaticReplyEnabled: counters?.nativeAttempts >= 5 || ended ? false : status?.event.result.autoReplyEnabled ?? null,
    confirmedInitialReplies: plan.initial_batch_confirmed_replies,
    confirmedLateReplies: plan.final_batch_confirmed_replies,
    longTermStabilityVerified: false,
    canReadClassGroups: false, canMessageFriends: false,
    constraints: 'Only exact filehelper 测试→收到, at most five replies per bounded Hook session. No arbitrary message sending or group reading. An API return is not delivery confirmation.'
  }};
}

async function command(name) {
  if (commandBusy) throw new Error('Another Hook command is awaiting acknowledgement');
  commandBusy = true;
  try {
    const before = await view();
    if (!before.publicStatus.hookActive) throw new Error('Hook is offline or heartbeat is stale; no action taken');
    if (name === 'arm_auto_reply_batch' && before.publicStatus.counters?.nativeAttempts > 0)
      throw new Error('This bounded test session is consumed. A new supervised session is required; no automatic restart or message was sent.');
    const issued = Date.now()/1000;
    await writeFile(commandPath, name+'\n', {encoding:'utf8', flag:'wx'});
    for (let i=0; i<40; i++) {
      await delay(250);
      const now = await view();
      const answer = now.current.find(r => r.time >= issued && (
        r.event.stage === 'control_error' ||
        (r.event.stage === 'control_result' && r.event.command === name) ||
        (name === 'stop' && r.event.stage === 'cleanup_complete')));
      if (answer) {
        if (answer.event.stage === 'control_error') throw new Error(answer.event.error);
        return answer.event.result ?? {hookStopped:true};
      }
    }
    throw new Error('Hook acknowledgement timed out. Outcome unknown; inspect status before retrying.');
  } finally { commandBusy = false; }
}

function result(work) {
  return async args => {
    try {
      const value = await work(args);
      return {content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
    } catch (error) { return {content:[{type:'text',text:error.message}],isError:true}; }
  };
}

export function createWechatMcp() {
  const server = new McpServer({name:'wechat-filehelper-test',version:'0.1.0'}, {
    instructions:'微信实验连接。只开放文件传输助手 测试→收到 的有界验证及状态；不可读取班级群、好友消息、任意发消息或扩展授权。先查 wechat_status；离线/异常必须报告，不可声称没有消息。工具结果不等于微信实际投递。长期稳定性尚未确认，不可自动重启Hook或无限重试。'
  });
  const read = {readOnlyHint:true,destructiveHint:false,openWorldHint:false};
  server.registerTool('wechat_status',{description:'查看本轮微信 Hook 心跳、测试计数和稳定性验证进度。不会启动或注入微信。',inputSchema:z.object({}),annotations:read},result(async()=> (await view()).publicStatus));
  server.registerTool('wechat_filehelper_test_events',{
    description:'仅列本轮文件传输助手 测试/收到 的验证事件。不是微信聊天记录或群通知读取。',
    inputSchema:z.object({limit:z.number().int().min(1).max(50).default(20)}),annotations:read
  },result(async({limit})=>({events:(await view()).events.slice(-limit).map(r=>({time:new Date(r.time*1000).toISOString(),event:r.event.payload.stage,conversation:'filehelper',text:r.event.payload.text}))})));
  server.registerTool('wechat_arm_filehelper_test',{
    description:'在当前尚未使用的有界 Hook 会话启用最多五次新 测试→收到 回复。仅当用户明确要求测试时调用；不启动Hook，不立即发送，不读取好友或群。已消耗会话不能重置。',
    inputSchema:z.object({}),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true}
  },result(()=>command('arm_auto_reply_batch')));
  server.registerTool('wechat_stop_test',{
    description:'正常卸载当前测试 Hook 并取消待发回复，不退出微信。',
    inputSchema:z.object({}),annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false}
  },result(()=>command('stop')));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mcp = createMcpHandler(createWechatMcp);
  const handle = toNodeHandler(mcp);
  const http = createServer(async(req,res)=>{
    if (req.url === '/healthz') {res.writeHead(200,{'Content-Type':'application/json'});res.end('{"service":"wechat-filehelper-test","up":true}');return;}
    if (req.url !== '/mcp') {res.writeHead(404);res.end();return;}
    await handle(req,res);
  });
  http.listen(4321,'127.0.0.1',()=>console.log('WeChat test MCP listening at http://127.0.0.1:4321/mcp'));
  process.on('SIGTERM',()=>http.close(()=>mcp.close()));
}
