// Operator-run validation of the two exact filehelper texts approved by Vincent.
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createConversationTools } from './conversation-tools.mjs';
const root='/opt/wechat-server';
const api=await createConversationTools({root,hasActiveTest:async()=>{
  const {round}=JSON.parse(await readFile(`${root}/mcp-state/current-round.json`,'utf8'));
  const state=JSON.parse(await readFile(`${root}/profile/attention-filehelper/${round}.json`,'utf8'));
  return !state.cleanup_complete;
}});
const now=Date.now();
const first=await api.queue.create({operation_id:'filehelper-immediate-1017-a',recipient_id:'filehelper',text:'发送测试1017-A',send_at:new Date(now+5000).toISOString()});
const second=await api.queue.create({operation_id:'filehelper-scheduled-1017-b',recipient_id:'filehelper',text:'定时测试1017-B',send_at:new Date(now+65000).toISOString(),expires_after_seconds:60});
console.log(JSON.stringify({first:first.job.intent,second:second.job.intent}));
const stop=api.start();
try {
  for(let i=0;i<100;i++) {
    await delay(2000);
    const jobs=await Promise.all([api.queue.get('filehelper-immediate-1017-a'),api.queue.get('filehelper-scheduled-1017-b')]);
    if(jobs.every(job=>!['pending','sending'].includes(job.status))) {
      console.log(JSON.stringify({results:jobs}));
      if(jobs.some(job=>job.status!=='sent')) process.exitCode=1;
      break;
    }
  }
} finally {stop();}
