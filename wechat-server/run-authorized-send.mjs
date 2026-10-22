// Private operator request file, containing an explicitly authorized one-time send.
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createConversationTools } from './conversation-tools.mjs';
const root='/opt/wechat-server';
const request=JSON.parse(await readFile(process.argv[2],'utf8'));
const api=await createConversationTools({root,hasActiveTest:async()=>{
  const {round}=JSON.parse(await readFile(`${root}/mcp-state/current-round.json`,'utf8'));
  const state=JSON.parse(await readFile(`${root}/profile/attention-filehelper/${round}.json`,'utf8'));
  return !state.cleanup_complete;
}});
let old;
try {old=await api.queue.get(request.operation_id);} catch(error){if(error.code!=='ENOENT')throw error;}
const created=await api.queue.create({...request,send_at:old?.intent.send_at ?? request.send_at ?? new Date(Date.now()+2000).toISOString()});
console.log(JSON.stringify({operation_id:created.job.operation_id,status:created.job.status}));
const stop=api.start();
try {
  for(let i=0;i<50;i++) {
    await delay(2000);
    const result=await api.queue.get(request.operation_id);
    if(!['pending','sending'].includes(result.status)) {
      console.log(JSON.stringify(result));
      if(result.status!=='sent')process.exitCode=1;
      break;
    }
  }
} finally {stop();}
