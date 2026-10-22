import { mkdir, open, readFile, rename, readdir } from 'node:fs/promises';
import { join } from 'node:path';

// Every operation has a durable identity. A claimed send is never replayed.
export class MessageQueue {
  constructor(directory, now = () => Date.now()) { this.directory=directory; this.now=now; this.tail=Promise.resolve(); }
  serial(action) {
    const result=this.tail.then(action);
    this.tail=result.catch(()=>{});
    return result;
  }
  path(id) {
    if (!/^[a-z0-9-]{8,64}$/.test(id)) throw new Error('operation_id must contain 8..64 lowercase letters, digits or hyphens');
    return join(this.directory, `${id}.json`);
  }
  async save(job) {
    const target=this.path(job.operation_id);
    const temp=await open(`${target}.tmp`,'w',0o600);
    try { await temp.writeFile(JSON.stringify(job)); await temp.sync(); } finally { await temp.close(); }
    await rename(`${target}.tmp`,target);
    const directory=await open(this.directory,'r');
    try { await directory.sync(); } finally { await directory.close(); }
    return job;
  }
  async get(id) { return JSON.parse(await readFile(this.path(id),'utf8')); }
  async list() {
    await mkdir(this.directory,{recursive:true,mode:0o700});
    const names=(await readdir(this.directory)).filter(name=>name.endsWith('.json'));
    return Promise.all(names.map(name=>this.get(name.slice(0,-5))));
  }
  create(input) { return this.serial(()=>this.createLocked(input)); }
  async createLocked({operation_id,recipient_id,text,send_at,expires_after_seconds=600}) {
    this.path(operation_id);
    if (!/^[a-z0-9-]{1,64}$/.test(recipient_id)) throw new Error('An enrolled recipient_id is required');
    if (typeof text!=='string' || text.length<1 || text.length>2000 || !text.trim()) throw new Error('Message must contain 1..2000 characters');
    if (!Number.isInteger(expires_after_seconds) || expires_after_seconds<1 || expires_after_seconds>600) throw new Error('Expiry must be 1..600 seconds');
    if (typeof send_at!=='string' || !/(Z|[+-]\d{2}:\d{2})$/.test(send_at)) throw new Error('send_at must include an explicit UTC offset, e.g. +08:00');
    const due=Date.parse(send_at);
    if (!Number.isFinite(due)) throw new Error('Invalid send_at timestamp');
    const intent={recipient_id,text,send_at:new Date(due).toISOString(),expires_after_seconds};
    try {
      const old=await this.get(operation_id);
      if (JSON.stringify(old.intent)!==JSON.stringify(intent)) throw new Error('operation_id already belongs to a different message');
      return {reused:true,job:old};
    } catch(error) { if(error.code!=='ENOENT') throw error; }
    if(due<this.now()-1000) throw new Error('Requested time has passed; create a new explicitly authorized request');
    const job={operation_id,intent,status:'pending',created_at:new Date(this.now()).toISOString()};
    await mkdir(this.directory,{recursive:true,mode:0o700});
    return {reused:false,job:await this.save(job)};
  }
  cancel(id) { return this.serial(()=>this.cancelLocked(id)); }
  async cancelLocked(id) {
    const job=await this.get(id);
    if(job.status==='cancelled') return job;
    if(job.status!=='pending') throw new Error(`Cannot cancel a ${job.status} message`);
    return this.save({...job,status:'cancelled',updated_at:new Date(this.now()).toISOString()});
  }
  recover() { return this.serial(()=>this.recoverLocked()); }
  async recoverLocked() {
    for(const job of await this.list()) {
      if(job.status==='sending') await this.save({...job,status:'uncertain',error:'Service stopped after the durable send claim. Do not resend without checking the conversation.'});
    }
  }
  tick(send) { return this.serial(()=>this.tickLocked(send)); }
  async tickLocked(send) {
    for(const job of (await this.list()).sort((a,b)=>a.intent.send_at.localeCompare(b.intent.send_at))) {
      const due=Date.parse(job.intent.send_at);
      if(job.status!=='pending' || due>this.now()) continue;
      if(this.now()>due+job.intent.expires_after_seconds*1000) {
        await this.save({...job,status:'expired',error:'Missed delivery window; not sent'});
        continue;
      }
      // Persist before invoking anything capable of sending. Exceptions are uncertain,
      // not retryable, unless the driver explicitly proves no send was attempted.
      await this.save({...job,status:'sending',claimed_at:new Date(this.now()).toISOString()});
      let outcome;
      try { outcome=await send(job); }
      catch(error) { outcome={status:'uncertain',error:error.message}; }
      if(!['sent','failed','uncertain','expired'].includes(outcome.status)) outcome={status:'uncertain',error:'Invalid driver result; check the conversation'};
      await this.save({...job,...outcome,updated_at:new Date(this.now()).toISOString()});
    }
  }
}
