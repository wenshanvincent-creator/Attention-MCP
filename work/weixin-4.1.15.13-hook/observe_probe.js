const module = Process.getModuleByName('Weixin.dll');
const base = module.base;
const counts = {};
const listeners = [];
function words(p, count) {
  const out=[];
  for(let i=0;i<count;i++) {
    try { out.push(p.add(i*8).readPointer().toString()); }
    catch(e) { out.push('unreadable'); break; }
  }
  return out;
}
for(const [name,rva] of [['addmsg_parse',0x1071310],['send_task',0x39f28c0],['send_request_copy',0x2e83dd0]]) {
  counts[name]=0;
  listeners.push(Interceptor.attach(base.add(rva), {
    onEnter(args) {
      counts[name]++;
      if(name==='send_task' && counts[name] <= 3) {
        send({stage:'send_task_shape',request:args[1].toString(),words:words(args[1],6),extra:words(args[3],5)});
      }
      if(name==='addmsg_parse' && counts[name]<=3) {
        send({stage:'parse_shape',object:args[0].toString(),words:words(args[0],14)});
      }
    }
  }));
}
send({stage:'hooks_installed',base:base.toString(),hooks:Object.keys(counts)});
setInterval(()=>send({stage:'counters',counts}),10000);
