// Bounded, native-only receive validation. No sender or GUI tools are called.
import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire('/runtime/package.json');
const {Client,StreamableHTTPClientTransport}=require('@modelcontextprotocol/client');
const client=new Client({name:'local-native-receive-validation',version:'1'});
const path='/opt/wechat-server/mcp-state/local-receive-1018.json';
const identity={conversation_id:'filehelper',consumer_id:'local_receive_1018'};
let state={status:'starting',started_at:new Date().toISOString(),expires_at:new Date(Date.now()+900000).toISOString(),message_ids:[],errors:[],messages_sent:0,cleanup_complete:false};
let ownsState=false;
async function save(){await writeFile(path,JSON.stringify(state,null,2));}
async function call(name,args){
  const r=await client.callTool({name,arguments:args});
  if(r.isError)throw new Error(JSON.stringify(r));
  return r.structuredContent;
}
try{
  try{
    const prior=JSON.parse(await readFile(path,'utf8'));
    throw new Error(`Existing validation ${prior.status}; do not silently restart or reset`);
  }catch(e){if(e.code!=='ENOENT')throw e;}
  ownsState=true;
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:4321/mcp')));
  await call('wechat_native_start_consumer',{...identity,mode:'from_now'});
  state.status='armed';await save();
  while(Date.now()<Date.parse(state.expires_at)){
    const batch=await call('wechat_native_poll',{...identity,limit:20});
    for(const m of batch.messages){
      if(m.text==='local-test-1018'&&!state.message_ids.includes(m.message_id))state.message_ids.push(m.message_id);
    }
    if(batch.batch_id&&batch.messages.length)await call('wechat_native_ack',{...identity,batch_id:batch.batch_id});
    state.last_heartbeat=new Date().toISOString();await save();
    if(state.message_ids.length>=2){state.status=state.message_ids.length===2?'two_distinct_native_messages_verified':'extra_matching_messages';break;}
    await delay(10000);
  }
  if(state.status==='armed')state.status='expired';
}catch(e){state.status='failed';state.errors.push(e.message);}
finally{
  await client.close();
  if(ownsState){state.cleanup_complete=true;await save();}
}
