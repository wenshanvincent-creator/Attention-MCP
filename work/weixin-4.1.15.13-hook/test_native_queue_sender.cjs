// Catch ownership regressions: freeing borrowed Frida buffers, releasing state
// before a queued task finishes, or retaining source/state after completion.
// Native routines are mocked: this does not validate the real DLL ABI.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const code = fs.readFileSync(__dirname+'/native_queue_sender.js','utf8');
function fixture({queueThrows=false, registryOccupied=false}={}) {
  const bytes = Buffer.alloc(0x800000);
  let next = 0x1000;
  const allocations = [], controls = new Map(), jobs = [], freed = [];
  const BASE = 0x180000000;
  const globals = new Map();
  class P {
    constructor(n) {this.n=Number(n);}
    add(x) {return new P(this.n+x);}
    isNull() {return this.n===0;}
    equals(p) {return this.n===p.n;}
    readPointer() {return globals.has(this.n) ? globals.get(this.n) : new P(bytes.readBigUInt64LE(this.n));}
    writePointer(p) {bytes.writeBigUInt64LE(BigInt(p.n),this.n);return this;}
    readU8() {return bytes.readUInt8(this.n);}
    readU32() {return bytes.readUInt32LE(this.n);}
    readU64() {return bytes.readBigUInt64LE(this.n);}
    writeU64(n) {bytes.writeBigUInt64LE(BigInt(n),this.n);return this;}
    writeU32(n) {bytes.writeUInt32LE(n,this.n);return this;}
    writeS32(n) {bytes.writeInt32LE(n,this.n);return this;}
    writeUtf8String(s) {bytes.write(s+'\0',this.n,'utf8');return this;}
    writeByteArray(a) {Buffer.from(a).copy(bytes,this.n);return this;}
  }
  const alloc=(n,owner='native')=>{const p=new P(next);next+=n+32;allocations.push({p:p.n,n,owner});return p;};
  const copy=(to,from,n)=>bytes.copy(bytes,to.n,from.n,from.n+n);
  const nativeFree=p=>{assert.equal(allocations.find(a=>a.p===p.n)?.owner,'native');freed.push(p.n);};
  function control(size,dispose=()=>{}) {
    const block=alloc(size+16);
    controls.set(block.n,{refs:1,dispose});
    return {object:block.add(16),block};
  }
  function retain(pair) {controls.get(pair.add(8).readPointer().n).refs++;}
  function release(pair) {
    const p=pair.add(8).readPointer();
    if (p.isNull()) return;
    const c=controls.get(p.n);assert(c && c.refs>0,'known live native owner');
    if (--c.refs===0) {c.dispose();nativeFree(p);}
  }
  function ownerDestroy(owner) {
    release(owner.add(0x18));
    const begin=owner.readPointer();
    if (!begin.isNull()) {
      const end=owner.add(8).readPointer();
      for (let p=begin.n;p<end.n;p+=16) release(new P(p));
      nativeFree(begin);
    }
  }
  const sentinel=alloc(0x50),mutex=alloc(0x60),scheduler=alloc(0x200);
  sentinel.add(0x19).writeByteArray([1]);sentinel.add(8).writePointer(sentinel);
  if (registryOccupied) {
    const node=alloc(0x50);node.writePointer(sentinel);node.add(0x20).writeU64(0);sentinel.add(8).writePointer(node);
  }
  globals.set(BASE+0xb9122b0,sentinel);globals.set(BASE+0xb9122c0,mutex);
  const service=control(0x40);service.object.add(0x10).writePointer(scheduler);
  function writePair(out,c) {out.writePointer(c.object);out.add(8).writePointer(c.block);}
  const handlers={
    0x74ac908:()=>0,0x74ac930:()=>0,0x45d10:()=>new P(1),
    0x47310:(_,out)=>{controls.get(service.block.n).refs++;writePair(out,service);return out;},
    0x6f4c70:out=>{const c=control(0x798);c.object.writePointer(new P(BASE+0x8e53588));
      for(const o of [0xb0,0x758]) c.object.add(o+24).writeU64(15);writePair(out,c);return out;},
    0xf910:(out,a,b,c,weak,id)=>{assert.equal(id,0);const state=control(1);writePair(out,state);return out;},
    0x19d11e0:input=>{
      const clone=alloc(0x108),vector=alloc(16);
      copy(vector,input.add(8).readPointer(),16);retain(vector);
      clone.add(8).writePointer(vector);clone.add(0x10).writePointer(vector.add(16));
      copy(clone.add(0x20),input.add(0x20),0xe8);retain(clone.add(0x20));return clone;
    },
    0x19d1090:ownerDestroy,
    0x19d16c0:(callable,shouldFree)=>{ownerDestroy(callable.add(8));if(shouldFree)nativeFree(callable);},
    0x3b4de0:(s,out,options,fn,final)=>{
      assert.equal(options.add(0x3c).readU32(),0,'ordinary queued job');
      if(queueThrows) throw new Error('queue failed before taking ownership');
      const callable=fn.add(0x38).readPointer();
      assert.equal(allocations.find(a=>a.p===callable.n)?.owner,'native','queue must own native callable storage');
      const job=control(0x190);controls.get(job.block.n).refs++;writePair(out,job);
      fn.add(0x38).writePointer(new P(0));
      jobs.push({callable,job});return out;
    }
  };
  const context=vm.createContext({Memory:{alloc:n=>alloc(n,'frida'),copy},ptr:n=>new P(n),Uint8Array,
    NativeFunction:function(address){assert(handlers[address.n-BASE],`unverified native entry ${address.n-BASE}`);return handlers[address.n-BASE];}});
  vm.runInContext(code,context);
  const sender=new context.WeChatNativeQueueSender(new P(BASE));
  return {sender,controls,service,scheduler,jobs,finish(){
    const {callable,job}=jobs.shift();
    const source=callable.add(8).readPointer().readPointer();
    assert.equal(bytes.subarray(source.n+0xb0,source.n+0xb0+10).toString(),'filehelper');
    assert.equal(bytes.subarray(source.n+0x758,source.n+0x758+6).toString(),'收到');
    callable.add(0x20).readPointer().writeByteArray([1]);
    handlers[0x19d16c0](callable,1);
    const pair=alloc(16,'frida');writePair(pair,job);release(pair);
  },assertReleased(){
    for(const [id,c] of controls) assert.equal(c.refs,id===service.block.n?1:0,`unreleased native owner ${id}`);
  }};
}
let f=fixture();
assert.equal(f.sender.submit().queued,true);
assert.equal(f.sender.poll().pending,1);
f.finish();assert.equal(f.sender.poll().completed,1);f.assertReleased();
f=fixture();f.sender.submit();assert.equal(f.sender.shutdown().submittedJobsMayStillComplete,1);
f.finish();f.assertReleased();
f=fixture({queueThrows:true});assert.throws(()=>f.sender.submit(),/queue failed/);
f.sender.shutdown();f.assertReleased();assert.equal(f.jobs.length,0);
f=fixture({registryOccupied:true});assert.throws(()=>f.sender.submit(),/identifier 0 is in use/);f.assertReleased();
f=fixture();f.scheduler.add(0x160).writeU32(2);
assert.throws(()=>f.sender.submit(),/not accepting/);f.assertReleased();
console.log('Passed: delayed native ownership, completion cleanup, detach before completion, failed queue cleanup, occupied ID and closed-queue rejection; no UI or task-return hook');
