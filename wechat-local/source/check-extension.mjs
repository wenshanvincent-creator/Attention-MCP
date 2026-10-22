import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire('/opt/attention/package.json');
const {Client,StreamableHTTPClientTransport}=require('@modelcontextprotocol/client');
const client=new Client({name:'wechat-extension-check',version:'1'});
try {
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:4321/mcp')));
  const tools=(await client.listTools()).tools.map(tool=>tool.name).sort();
  assert.deepEqual(tools,['wechat_arm_filehelper_test','wechat_cancel_message','wechat_list_conversations',
    'wechat_message_status','wechat_read_group','wechat_schedule_message','wechat_send_message',
    'wechat_status','wechat_stop_test','wechat_test_events'].sort());
  async function call(name,args={}) {
    const result=await client.callTool({name,arguments:args});
    assert.ok(!result.isError,JSON.stringify(result));
    return result;
  }
  const conversations=(await call('wechat_list_conversations')).structuredContent.conversations;
  assert.deepEqual(conversations.map(item=>item.id).sort(),['filehelper','lala-haotian','phage']);
  const received=await call('wechat_read_group',{group_id:'lala-haotian'});
  assert.equal(received.structuredContent.status,'read');
  assert.equal(received.content.filter(item=>item.type==='image').length,1);
  assert.equal(received.structuredContent.cleanup_error,undefined);
  const phage=(await call('wechat_message_status',{operation_id:'phage-astrill-question-1017'})).structuredContent;
  assert.equal(phage.status,'sent');
  assert.equal(phage.visible_in_conversation,true);
  const status=(await call('wechat_status')).structuredContent;
  assert.equal(status.desktop.ready,true); assert.equal(status.automaticReplyActive,false);
  assert.equal(status.capabilities.friendMessaging,true); assert.equal(status.capabilities.scheduling,true);
  console.log(JSON.stringify({tools,conversations,groupReadImage:true,restoredFilehelper:true,
    realSendReceipt:phage,status,newMessagesSentByThisCheck:0}));
} finally {await client.close();}
