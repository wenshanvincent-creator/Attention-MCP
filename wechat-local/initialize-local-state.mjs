// Run once against the restored LOCAL Linux volume, before any MCP scheduler starts.
import { readFile, copyFile, mkdir, writeFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { MessageQueue } from './mcp-runtime/message-queue.mjs';

const root='/restore';
const control=`${root}/mcp-state`;
const profile=`${root}/profile/attention-filehelper`;
const checkpoint=`${control}/checkpoints/local-initialization`;
await access(`${control}/structured-data/consumer-progress.sqlite`);
await access(`${profile}/conversations.json`);
await mkdir(checkpoint,{recursive:true,mode:0o700});
const marker=`${checkpoint}/complete.json`;
try {
  console.log(await readFile(marker,'utf8'));
  process.exit(0);
} catch(error) {
  if(error.code!=='ENOENT') throw error;
}

const queue=new MessageQueue(`${control}/messages`);
const jobs=await queue.list();
const statuses={};
for(const job of jobs) {
  statuses[job.status]=(statuses[job.status]??0)+1;
  if(['pending','sending'].includes(job.status)) {
    await copyFile(queue.path(job.operation_id),`${checkpoint}/${job.operation_id}.original.json`,constants.COPYFILE_EXCL);
  }
}
// An old pending request is never authorization to send after this migration.
for(const job of jobs) if(job.status==='pending') await queue.cancel(job.operation_id);
await queue.recover(); // Previously claimed sends become uncertain, never retried.

for(const name of ['qualification.json','native-qualification.json','current-round.json']) {
  await copyFile(`${control}/${name}`,`${checkpoint}/${name}`,constants.COPYFILE_EXCL);
}
for(const name of ['qualification.json','native-qualification.json']) {
  await writeFile(`${control}/${name}`,JSON.stringify({
    status:'local_not_yet_qualified',deployment:'windows_docker_desktop',
    historical_evidence:`checkpoints/local-initialization/${name}`,
    inherited_evidence_is_local_acceptance:false,
  }),{mode:0o600});
}
const round='local-migration-idle';
await writeFile(`${profile}/${round}.json`,JSON.stringify({
  round,status:'idle_no_listener',cleanup_complete:true,
  received_triggers:0,send_attempts:0,verified_replies:0,errors:[],max_replies:0,
}),{mode:0o600});
await writeFile(`${profile}/${round}.jsonl`,'',{mode:0o600});
await writeFile(`${control}/current-round.json`,JSON.stringify({round}),{mode:0o600});
const ledger=await readFile(`${control}/structured-data/consumer-progress.sqlite`);
const summary={initialized:true,queue_statuses_before:statuses,
  pending_cancelled:jobs.filter(x=>x.status==='pending').length,
  claimed_marked_uncertain:jobs.filter(x=>x.status==='sending').length,
  original_queue_records:jobs.length,
  consumer_ledger_sha256:createHash('sha256').update(ledger).digest('hex'),
  consumer_progress_reset:false,old_desktop_binding_requires_reverification:true,
  local_listener_started:false,messages_sent:0,
};
await writeFile(marker,JSON.stringify(summary),{mode:0o600,flag:'wx'});
console.log(JSON.stringify(summary));
