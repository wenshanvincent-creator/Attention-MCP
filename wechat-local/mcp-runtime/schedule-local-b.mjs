// Vincent authorized this exact one-time filehelper text; never resubmit A.
import {createRequire} from 'node:module';
const require=createRequire('/runtime/package.json');
const {Client,StreamableHTTPClientTransport}=require('@modelcontextprotocol/client');
const c=new Client({name:'local-scheduled-b',version:'1'});
try {
  await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:4321/mcp')));
  const existing=await c.callTool({name:'wechat_message_status',arguments:{operation_id:'local-filehelper-1018-b'}});
  if (!existing.isError) {
    console.log(JSON.stringify(existing.structuredContent));
  } else {
    const result=await c.callTool({name:'wechat_schedule_message',arguments:{
      operation_id:'local-filehelper-1018-b',recipient_id:'filehelper',text:'本地定时测试1018-B',
      send_at:new Date(Date.now()+60000).toISOString()
    }});
    if(result.isError) throw new Error(JSON.stringify(result));
    console.log(JSON.stringify(result.structuredContent));
  }
} finally {await c.close();}
