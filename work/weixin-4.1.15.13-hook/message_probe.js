// Bounded read-only observation. Only the owner's test tokens are logged.
const wxModule = Process.getModuleByName('Weixin.dll');
const base = wxModule.base;
const allowed = new Set(['filehelper', '测试', '收到']);
const counts = {send: 0, parse: 0, matchedReceive: 0, copy: 0, destruction: 0};
function inspect(root) {
  const queue = [{p: root, path: 'root', depth: 0}];
  const seen = new Set();
  const matches = [];
  const shape = [];
  while (queue.length && seen.size < 96) {
    const {p, path, depth} = queue.shift();
    const key = p.toString();
    if (p.isNull() || seen.has(key)) continue;
    seen.add(key);
    try {
      const raw = p.readUtf8String(10);
      const text = raw.split('\0')[0];
      if (allowed.has(text)) matches.push({path, format: 'utf8', text});
    } catch (_) {}
    try {
      const size = p.add(16).readU64().toNumber();
      const capacity = p.add(24).readU64().toNumber();
      if (size > 0 && size <= 10 && capacity >= size && capacity < 0x100000) {
        const data = capacity <= 15 ? p : p.readPointer();
        const text = data.readUtf8String(size);
        if (allowed.has(text)) matches.push({path, format: 'msvc_string', text});
      }
    } catch (_) {}
    if (depth >= 4) continue;
    for (let offset = 0; offset < (depth === 0 ? 0x70 : 0x48); offset += 8) {
      try {
        const child = p.add(offset).readPointer();
        if (depth === 0) shape.push(child.toString());
        if (child.compare(ptr('0x100000000')) < 0) continue;
        const range = Process.findRangeByAddress(child);
        if (!range || !range.protection.startsWith('r') || range.protection.includes('x')) continue;
        queue.push({p: child.and(ptr('0xfffffffffffffffc')), path: path + '+' + offset.toString(16), depth: depth + 1});
      } catch (_) {}
    }
  }
  return {matches, shape, visited: seen.size};
}
Interceptor.attach(base.add(0x39f28c0), {
  onEnter(args) {
    counts.send++;
    if (counts.send > 3) return;
    send({stage: 'outgoing_observation', ...inspect(args[1]),
      callers: Thread.backtrace(this.context, Backtracer.ACCURATE).slice(0, 10).map(a => a.sub(base).toString())});
  }
});
function observeReceived(object, method, context) {
  counts.parse++;
  const result = inspect(object);
  if (result.matches.length) {
    if (result.matches.some(m => m.text === 'filehelper')) counts.matchedReceive++;
    send({stage: 'receive_token_observation', method, ...result,
      callers: context ? Thread.backtrace(context, Backtracer.ACCURATE).slice(0, 12).map(a => a.sub(base).toString()) : []});
  }
}
// 0x1071310 clears AddMsg. Inspect before clearing, never after it.
Interceptor.attach(base.add(0x1071310), {
  onEnter(args) { observeReceived(args[0], 'before_clear'); }
});
// 0x1071440 dispatches protobuf wire tags and populates the AddMsg fields.
Interceptor.attach(base.add(0x1071440), {
  onEnter(args) { this.object = args[0]; },
  onLeave() { observeReceived(this.object, 'after_parse'); }
});
// Statically verified AddMsg MergeFrom implementation and destructor entry.
Interceptor.attach(base.add(0x1070b40), {
  onEnter(args) { counts.copy++; observeReceived(args[1], 'copy_source', this.context); }
});
Interceptor.attach(base.add(0x1073940), {
  onEnter(args) { counts.destruction++; observeReceived(args[0], 'before_destruction', this.context); }
});
send({stage: 'message_observer_ready', version: '4.1.15.13', mode: 'read_only'});
setInterval(() => send({stage: 'counters', counts}), 30000);
