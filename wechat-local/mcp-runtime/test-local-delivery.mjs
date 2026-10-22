// Exact one-time filehelper test authorized by Vincent on 2026-10-18.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire('/runtime/package.json');
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const client = new Client({ name: 'local-authorized-delivery-test', version: '1' });
try {
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:4321/mcp')));
  async function call(name, args) {
    const response = await client.callTool({name, arguments:args});
    assert.ok(!response.isError, JSON.stringify(response));
    return response.structuredContent;
  }
  const immediate = await call('wechat_send_message', {
    operation_id:'local-filehelper-1018-a',recipient_id:'filehelper',text:'本地发送测试1018-A'
  });
  console.log(JSON.stringify({stage:'immediate',receipt:immediate}));
  assert.equal(immediate.status, 'sent');
  const existing = await client.callTool({name:'wechat_message_status',arguments:{operation_id:'local-filehelper-1018-b'}});
  let scheduled;
  if (!existing.isError) {
    scheduled = existing.structuredContent;
  } else {
    scheduled = await call('wechat_schedule_message', {
      operation_id:'local-filehelper-1018-b',recipient_id:'filehelper',text:'本地定时测试1018-B',
      send_at:new Date(Date.now()+60000).toISOString()
    });
  }
  console.log(JSON.stringify({stage:'scheduled',receipt:scheduled}));
} finally {
  await client.close();
}
