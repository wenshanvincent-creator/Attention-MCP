// Candidate for this exact DLL: all asynchronous callbacks belong to WeChat.
// No JavaScript callback or Frida allocation is placed in its native task queue.
globalThis.WeChatNativeQueueSender = class {
  constructor(base) {
    this.base = base;
    this.pending = [];
    this.fn = (rva, result, parameters) => new NativeFunction(base.add(rva), result, parameters);
    this.factory = this.fn(0x6f4c70, 'pointer', ['pointer']);
    this.clone = this.fn(0x19d11e0, 'pointer', ['pointer']);
    this.completion = this.fn(0xf910, 'pointer', ['pointer','pointer','pointer','pointer','pointer','uint64']);
    this.destroyOwner = this.fn(0x19d1090, 'void', ['pointer']);
    this.deleteCallable = this.fn(0x19d16c0, 'void', ['pointer','uint8']);
    this.getHub = this.fn(0x45d10, 'pointer', []);
    this.getService = this.fn(0x47310, 'pointer', ['pointer','pointer']);
    // This builder queues the owned job; it bypasses 0x2F9FD0's inline branch.
    this.queue = this.fn(0x3b4de0, 'pointer', ['pointer','pointer','pointer','pointer','pointer']);
    this.lock = this.fn(0x74ac908, 'int', ['pointer']);
    this.unlock = this.fn(0x74ac930, 'int', ['pointer']);
  }
  buffer(size) {
    const p = Memory.alloc(size);
    p.writeByteArray(new Uint8Array(size));
    return p;
  }
  releasePair(pair) {
    if (pair.add(8).readPointer().isNull()) return;
    // The verified owner destructor sees an empty vector and empty functions,
    // followed by exactly this shared pair. It only releases the native owner.
    const owner = this.buffer(0x100);
    Memory.copy(owner.add(0x18), pair, 16);
    pair.writePointer(ptr(0));
    pair.add(8).writePointer(ptr(0));
    this.destroyOwner(owner);
  }
  checkUnregisteredCompletionId() {
    // Native wrappers allocate identifiers 1..N. Do not erase an existing ID 0.
    // Inspect only numeric registry keys, under the registry's native mutex.
    const mutex = this.base.add(0xb9122c0).readPointer();
    if (this.lock(mutex) !== 0) throw new Error('Completion registry lock failed');
    try {
      const sentinel = this.base.add(0xb9122b0).readPointer();
      let node = sentinel.add(8).readPointer();
      for (let depth = 0; depth < 64; depth++) {
        if (node.add(0x19).readU8() !== 0) return;
        if (node.add(0x20).readU64().toString() === '0') {
          throw new Error('Completion identifier 0 is in use');
        }
        node = node.readPointer();
      }
      throw new Error('Completion registry traversal exceeded its bound');
    } finally { this.unlock(mutex); }
  }
  submit() {
    this.checkUnregisteredCompletionId();
    const servicePair = this.buffer(16);
    const sourcePair = this.buffer(16);
    const resultPair = this.buffer(16);
    const callable = this.buffer(0x40);
    const finalCallback = this.buffer(0x40);
    const input = this.buffer(0x108);
    const noops = [this.buffer(0x40),this.buffer(0x40),this.buffer(0x40)];
    const weakOwner = this.buffer(16);
    let completionConstructed = false;
    let cloned = ptr(0);
    let record = null;
    try {
      this.getService(this.getHub(), servicePair);
      const service = servicePair.readPointer();
      if (service.isNull()) throw new Error('Native queue service unavailable');
      const scheduler = service.add(0x10).readPointer();
      if (scheduler.isNull() || (scheduler.add(0xe9).readU8() & 1) !== 0 ||
          (scheduler.add(0x160).readU32() & 2) !== 0) {
        throw new Error('Native queue is not accepting ordinary queued jobs');
      }
      this.factory(sourcePair);
      const source = sourcePair.readPointer();
      if (!source.readPointer().equals(this.base.add(0x8e53588))) throw new Error('Unexpected source type');
      for (const [offset,text,length] of [[0xb0,'filehelper',10],[0x758,'收到',6]]) {
        const str = source.add(offset);
        if (str.add(16).readU64().toString() !== '0' || str.add(24).readU64().toString() !== '15') {
          throw new Error('Expected an empty native small string');
        }
        str.writeUtf8String(text);
        str.add(16).writeU64(length);
      }
      source.add(0x118).writeU32(1);
      source.add(0x1c8).writeU64(6);
      input.writePointer(this.base.add(0x91123e8));
      input.add(8).writePointer(sourcePair);
      input.add(0x10).writePointer(sourcePair.add(16));
      input.add(0x18).writePointer(sourcePair.add(16));
      this.completion(input.add(0x20), noops[0], noops[1], noops[2], weakOwner, 0);
      completionConstructed = true;
      cloned = this.clone(input);
      if (cloned.isNull()) throw new Error('Native callable clone failed');
      // clone owns native vector storage; the input vector is merely borrowed.
      input.add(8).writePointer(ptr(0));
      input.add(0x10).writePointer(ptr(0));
      input.add(0x18).writePointer(ptr(0));
      callable.add(0x38).writePointer(cloned);
      const options = this.buffer(0x40);
      options.add(0x18).writeU64(15); // empty native small-string name
      options.add(0x38).writeS32(-1); // inherit source line
      // Own job flags are zero: queue normally, without the manual-execution bit.
      record = {input, queuedAt:Date.now(), completionObserved:false};
      this.pending.push(record);
      this.queue(scheduler, resultPair, options, callable, finalCallback);
      if (!callable.add(0x38).readPointer().isNull()) throw new Error('Native queue did not take callable ownership');
      return {queued:true, nativeOwned:true, deliveryVerified:false};
    } finally {
      // On uncertain submission, never submit again. A moved callable belongs to
      // the native job; only an unconsumed callable can be deleted here.
      if (!cloned.isNull() && !callable.add(0x38).readPointer().isNull()) {
        this.deleteCallable(cloned, 1);
        callable.add(0x38).writePointer(ptr(0));
      }
      input.add(8).writePointer(ptr(0));
      input.add(0x10).writePointer(ptr(0));
      input.add(0x18).writePointer(ptr(0));
      if (completionConstructed && record === null) this.destroyOwner(input.add(8));
      this.releasePair(resultPair);
      this.releasePair(sourcePair);
      this.releasePair(servicePair);
    }
  }
  poll() {
    let completed = 0;
    for (let i = this.pending.length-1; i >= 0; i--) {
      const record = this.pending[i];
      if (record.input.add(0x20).readPointer().readU8() === 0) continue;
      record.completionObserved = true;
      this.destroyOwner(record.input.add(8));
      this.pending.splice(i,1);
      completed++;
    }
    return {completed, pending:this.pending.length};
  }
  shutdown() {
    // Submitted jobs retain their own native copies and can finish after detach.
    // Release only our monitoring references; do not cancel WeChat's jobs.
    const pending = this.pending.length;
    for (const record of this.pending) this.destroyOwner(record.input.add(8));
    this.pending.length = 0;
    return {releasedMonitoringReferences:true, submittedJobsMayStillComplete:pending};
  }
};
