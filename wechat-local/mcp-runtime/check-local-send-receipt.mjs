import { createRequire } from 'node:module';
const require=createRequire('/runtime/package.json');
const {Client,StreamableHTTPClientTransport}=require('@modelcontextprotocol/client');
const c=new Client({name:'local-send-reconciliation',version:'1'});
try {
  await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:4321/mcp')));
  const r=await c.callTool({name:'wechat_native_read_messages',arguments:{conversation_id:'filehelper',limit:10}});
  if(r.isError) throw new Error(JSON.stringify(r));
  const matches=r.structuredContent.messages.filter(m=>JSON.stringify(m).includes('本地发送测试1018-A'));
  console.log(JSON.stringify({matches:matches.length,records:matches,newSends:0}));
}finally{await c.close();}
