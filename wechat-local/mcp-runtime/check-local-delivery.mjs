import {createRequire} from 'node:module';
const require=createRequire('/runtime/package.json');
const {Client,StreamableHTTPClientTransport}=require('@modelcontextprotocol/client');
const c=new Client({name:'local-delivery-status',version:'1'});
try {
  await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:4321/mcp')));
  for(const operation_id of ['local-filehelper-1018-a','local-filehelper-1018-b']){
    const r=await c.callTool({name:'wechat_message_status',arguments:{operation_id}});
    console.log(JSON.stringify({operation_id,...r.structuredContent}));
  }
}finally{await c.close();}
