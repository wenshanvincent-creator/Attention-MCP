// Exercises the real receive/queue rules with mocked native I/O, never WeChat.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(__dirname + '/filehelper_probe.js', 'utf8');
function setup() {
  const hooks = new Map();
  const timers = new Map();
  let timerId = 0;
  const pointer = n => ({add: x => pointer(n + x), equals: p => p.value === n, value: n});
  const context = vm.createContext({
    Process: {getModuleByName: () => ({base: pointer(0)}), getCurrentThreadId: () => 1},
    Interceptor: {attach(address, callback) {assert.equal(typeof callback, 'function'); hooks.set(address.value, callback);}, detachAll() {}, flush() {}},
    rpc: {exports: {}}, send() {}, setInterval(fn) {timers.set(++timerId,fn);return timerId;}, clearInterval(id) {timers.delete(id);}, assert,
  });
  vm.runInContext(source + `
    const delivered = [];
    protoString = p => p.text;
    queueSender = {pending:[], poll:()=>({completed:0,pending:0}), shutdown:()=>({})};
    submitReceivedToNativeQueue = function () {
      nativeAttempted = true;
      counts.nativeAttempts++;
      delivered.push(latestTest.id);
    };
    function incoming(id, recipient='filehelper', body='测试') {
      observeReceive({
        readPointer: () => addmsgVtable,
        add: offset => ({
          text: offset === 0x18 ? recipient : body,
          readU32: () => offset === 0x6c ? 0x1c : offset === 0x14 ? 1 : startedAt,
          readU64: () => ({toString: () => String(id)})
        })
      });
    }
  `, context);
  assert.equal(hooks.has(0xd8244a), false, 'Do not hook the task return boundary');
  for (const fn of timers.values()) fn(); // Include the real periodic heartbeat.
  return code => vm.runInContext(code, context);
}
let run = setup();
run(`rpc.exports.armAutoReplyBatch();
  incoming(0, 'other'); incoming(1, 'filehelper', 'other');
  for(let id=10; id<18; id++) {incoming(id); incoming(id);}
  assert.equal(pendingReplies.length, 5);
  assert.equal(autoReplyEnabled, false);
  for(let i=0;i<9;i++) pumpReplies();
  assert.equal(delivered.join(','), '10,11,12,13,14');
  assert.equal(counts.nativeAttempts, 5);
  assert.equal(pendingReplies.length, 0);`);
run = setup();
run(`rpc.exports.armAutoReplyOnce(); incoming(10); incoming(11);
  pumpReplies(); pumpReplies(); assert.equal(delivered.join(','), '10');`);
run = setup();
run(`rpc.exports.armAutoReplyBatch(); incoming(10); rpc.exports.shutdown();
  pumpReplies(); assert.equal(delivered.length, 0); assert.equal(autoReplyEnabled, false);`);
run = setup();
run(`rpc.exports.armAutoReplyBatch(); incoming(10); incoming(11);
  submitReceivedToNativeQueue = () => {throw new Error('simulated native failure');};
  pumpReplies(); assert.equal(pendingReplies.length, 0); assert.equal(autoReplyEnabled, false);`);
console.log('Passed: five-reply cap, exact scope, ID deduplication, one-shot behavior, shutdown cancellation, failure stops queue, no return listeners');
