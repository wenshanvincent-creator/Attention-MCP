// Real regressions: restart must not duplicate sends, clock expiry must not send late,
// and reusing an operation ID must not silently change the recipient or message.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageQueue } from './message-queue.mjs';
const directory=await mkdtemp(join(tmpdir(),'wechat-queue-'));
let now=Date.parse('2026-10-17T10:00:00Z');
const queue=new MessageQueue(directory,()=>now);
const intent={operation_id:'schedule-check-1',recipient_id:'filehelper',text:'定时测试',send_at:'2026-10-17T18:01:00+08:00'};
try {
  await queue.create(intent);
  assert.equal((await queue.create({...intent,send_at:'2026-10-17T10:01:00Z'})).reused,true);
  await assert.rejects(queue.create({...intent,text:'different'}),/different message/);
  await assert.rejects(queue.create({...intent,operation_id:'invalid-time-1',send_at:'2026-10-17T10:01:00'}),/explicit UTC offset/);
  let sends=0;
  const send=async()=>{sends++;return {status:'sent',receipt:{visible:true}};};
  await queue.tick(send); assert.equal(sends,0);
  now+=60000;
  await Promise.all([queue.tick(send),queue.tick(send)]); assert.equal(sends,1);
  const restored=new MessageQueue(directory,()=>now);
  await restored.recover(); await restored.tick(send); assert.equal(sends,1);
  await queue.create({...intent,operation_id:'crash-check-1',send_at:new Date(now).toISOString()});
  await queue.save({...await queue.get('crash-check-1'),status:'sending'});
  await restored.recover(); await restored.tick(send);
  assert.equal((await restored.get('crash-check-1')).status,'uncertain'); assert.equal(sends,1);
  await queue.create({...intent,operation_id:'late-check-1',send_at:new Date(now).toISOString(),expires_after_seconds:60});
  now+=61000; await queue.tick(send);
  assert.equal((await queue.get('late-check-1')).status,'expired'); assert.equal(sends,1);
  await queue.create({...intent,operation_id:'cancel-check-1',send_at:new Date(now+60000).toISOString()});
  await queue.cancel('cancel-check-1'); now+=60000; await queue.tick(send);
  assert.equal((await queue.get('cancel-check-1')).status,'cancelled'); assert.equal(sends,1);
  await queue.create({...intent,operation_id:'prepare-expiry-1',send_at:new Date(now).toISOString()});
  await queue.tick(async()=>({status:'expired',error:'Delivery window expired during input verification; not sent'}));
  assert.equal((await queue.get('prepare-expiry-1')).status,'expired');
  await queue.tick(send); assert.equal(sends,1);
  await queue.create({...intent,operation_id:'restart-pending-1',send_at:new Date(now+60000).toISOString()});
  const resumed=new MessageQueue(directory,()=>now);
  await resumed.recover();
  assert.equal((await resumed.get('restart-pending-1')).status,'pending');
  now+=60000; await resumed.tick(send); await resumed.tick(send);
  assert.equal((await resumed.get('restart-pending-1')).status,'sent'); assert.equal(sends,2);
  console.log('PASS timezone, idempotency, restart uncertainty, no replay, late expiry');
} finally { await rm(directory,{recursive:true,force:true}); }
