// Owner-scoped 4.1.15.13 probe: exact filehelper/test tokens only.
// All listeners are true entry/instruction probes, with no return interception.
// The host verifies original hook bytes and prevents concurrent probe runners.
const base = Process.getModuleByName('Weixin.dll').base;
const addmsgVtable = base.add(0x8fc0ec8);
const textVtable = base.add(0x8e53588);
const counts = {parsed: 0, uniqueTests: 0, nativeAttempts: 0, replyCgiRequests: 0, workerBoundaries: 0};
const seen = new Set();
const startedAt = Math.floor(Date.now() / 1000);
let queueSender = null;
let shuttingDown = false;
let latestTest = null;
let autoReplyEnabled = false;
let nativeAttempted = false;
const pendingReplies = [];
let automaticReplyLimit = 1;
let activeNativeAttempt = false;
let lastSendResult = null;
let lastObservedSender = null;

function stdString(p, limit) {
  const n = p.add(16).readU64().toNumber();
  const cap = p.add(24).readU64().toNumber();
  if (n < 0 || n > limit || cap < n || cap > 0x100000) throw new Error('Invalid native string layout');
  return n === 0 ? '' : (cap <= 15 ? p : p.readPointer()).readUtf8String(n);
}
function protoString(p, limit) {
  return stdString(p.readPointer().add(8).readPointer(), limit);
}
function observeReceive(object) {
  counts.parsed++;
  try {
    if (!object.readPointer().equals(addmsgVtable)) return;
    const flags = object.add(0x6c).readU32();
    if ((flags & 0x1c) !== 0x1c || object.add(0x14).readU32() !== 1) return;
    // Gate on recipient before accessing message content.
    if (protoString(object.add(0x18), 128) !== 'filehelper') return;
    if (protoString(object.add(0x20), 16) !== '测试') return;
    if (object.add(0x48).readU32() < startedAt) return;
    const id = object.add(0x50).readU64().toString();
    if (seen.has(id)) return;
    seen.add(id);
    latestTest = {id, receivedAt: Date.now()};
    counts.uniqueTests++;
    send({stage: 'filehelper_test_received', conversation: 'filehelper', text: '测试', id});
    if (autoReplyEnabled) {
      pendingReplies.push(latestTest);
      autoReplyEnabled = counts.nativeAttempts + pendingReplies.length < automaticReplyLimit;
      send({stage: 'auto_reply_queued', id, conversation: 'filehelper', text: '收到'});
    }
  } catch (e) {
    send({stage: 'filehelper_decode_error', error: String(e)});
  }
}
// MergeFrom's source is already parsed. This avoids the parser onLeave hook.
Interceptor.attach(base.add(0x1070b40), function (args) {
  observeReceive(args[1]);
});
// Observe only the exact filehelper reply reaching the actual text-CGI builder.
Interceptor.attach(base.add(0x39f28c0), function (args) {
    try {
      const request = args[1];
      if (!request.readPointer().equals(base.add(0x93d4ec8)) || request.add(0x10).readU32() !== 1) return;
      const element = request.add(8).readPointer().readPointer();
      if (protoString(element.add(8), 128) !== 'filehelper') return;
      if (stdString(element.add(0x10).readPointer(), 16) !== '收到') return;
      counts.replyCgiRequests++;
      send({stage: 'filehelper_reply_cgi_built', conversation: 'filehelper', text: '收到'});
    } catch (e) { send({stage: 'reply_cgi_observation_error', error: String(e)}); }
});
// Compare this version's normal desktop-send result and source initialization.
function sourceShape(source) {
  const fields = {};
  for (const offset of [0x98,0x9c,0xa0,0xa4,0xa8,0xd0,0xd8,0x100,0x108,0x110,0x118,0x11c,0x140,0x1c8]) {
    fields['0x'+offset.toString(16)] = source.add(offset).readU32();
  }
  fields.uuidLength = source.add(0x708).readU64().toString();
  return fields;
}
Interceptor.attach(base.add(0x178f100), function (args) {
  try {
    const source = args[2].readPointer();
    if (!source.readPointer().equals(textVtable)) return;
    if (stdString(source.add(0xb0),128) !== 'filehelper') return;
    const length = source.add(0x768).readU64().toNumber();
    if (length !== 6) return;
    const text = stdString(source.add(0x758),16);
    if (!['测试','收到'].includes(text)) return;
    lastObservedSender = {manager: args[0].toString(), threadId: this.threadId, text, shape: sourceShape(source), sendFlag: args[3].toUInt32() & 255, callerRva: this.returnAddress.sub(base).toString(), bridgeCall: activeNativeAttempt};
    send({stage:'sender_baseline_enter', ...lastObservedSender});
  } catch (e) { send({stage:'sender_observation_error', error:String(e)}); }
});
function submitReceivedToNativeQueue() {
  if (!latestTest || counts.nativeAttempts >= automaticReplyLimit) throw new Error('No available validation reply');
  nativeAttempted = true;
  counts.nativeAttempts++;
  if (!queueSender) queueSender = new WeChatNativeQueueSender(base);
  lastSendResult = queueSender.submit();
  send({stage:'native_reply_task_submitted', conversation:'filehelper', text:'收到', result:lastSendResult});
}
// Submit from the agent thread. The native job later invokes WeChat's own text
// callback on its own scheduler; no code is injected into another task's return.
function pumpReplies() {
  if (shuttingDown || activeNativeAttempt) return;
  try {
    if (queueSender) {
      const progress = queueSender.poll();
      if (progress.completed) send({stage:'native_reply_tasks_completed', ...progress});
      if (progress.pending) return;
    }
    if (!pendingReplies.length) return;
    latestTest = pendingReplies.shift();
    activeNativeAttempt = true;
    try { submitReceivedToNativeQueue(); }
    finally { activeNativeAttempt = false; }
  } catch (e) {
    autoReplyEnabled = false;
    pendingReplies.length = 0;
    clearInterval(queueTimer);
    send({stage:'native_queue_test_failed', error:String(e)});
  }
}
const queueTimer = setInterval(pumpReplies, 100);
rpc.exports = {
  diagnoseLastTest(id, receivedAt) {
    if (!/^[0-9]+$/.test(id) || nativeAttempted || pendingReplies.length) throw new Error('Invalid or consumed diagnostic test');
    latestTest = {id, receivedAt, provenance: 'same_process_verified_receive_log'};
    pendingReplies.push(latestTest);
    return {queued: true, diagnosticOnlyTarget: 'filehelper', deliveryVerified: false};
  },
  armAutoReplyOnce() {
    if (nativeAttempted || pendingReplies.length || autoReplyEnabled) throw new Error('Validation run already armed or consumed');
    autoReplyEnabled = true;
    return {autoReplyEnabled, automaticReplyLimit: 1};
  },
  armAutoReplyBatch() {
    if (nativeAttempted || pendingReplies.length || autoReplyEnabled) throw new Error('Validation run already armed or consumed');
    automaticReplyLimit = 5;
    autoReplyEnabled = true;
    return {autoReplyEnabled, automaticReplyLimit};
  },
  shutdown() {
    shuttingDown = true;
    autoReplyEnabled = false;
    pendingReplies.length = 0;
    clearInterval(queueTimer);
    const resources = queueSender ? queueSender.shutdown() : null;
    Interceptor.detachAll();
    Interceptor.flush();
    clearInterval(heartbeat);
    return {hooksDetached: true, pendingSendCancelled: true, nativeResources:resources};
  },
  status() { return {counts, senderReady: queueSender !== null, backend:'native_owned_queue_candidate', latestTest, nativeAttempted, pendingNativeTest: pendingReplies.length > 0 || (!!queueSender && queueSender.pending.length > 0), pendingReplies: pendingReplies.length, nativePending:queueSender ? queueSender.pending.length : 0, automaticReplyLimit, autoReplyEnabled, lastSendResult, lastObservedSender}; },
  sendReceivedOnce() {
    if (nativeAttempted || pendingReplies.length || autoReplyEnabled || !latestTest) throw new Error('No available observed test');
    pendingReplies.push(latestTest);
    return {queued: true, deliveryVerified: false};
  }
};
send({stage: 'filehelper_probe_ready', autoReplyEnabled, automaticReplyLimit: 1});
const heartbeat = setInterval(() => send({stage:'counters', counts, senderReady:queueSender !== null, backend:'native_owned_queue_candidate', nativePending:queueSender ? queueSender.pending.length : 0}), 30000);
