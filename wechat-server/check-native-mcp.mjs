// Isolated loopback SDK check. Does not replace the live MCP or send messages.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createNativeTools } from './native-tools.mjs';

const require = createRequire('/opt/attention/package.json');
const { McpServer, createMcpHandler } = require('@modelcontextprotocol/server');
const { toNodeHandler } = require('@modelcontextprotocol/node');
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const { z } = require('zod');
const backend = createNativeTools({ root: '/opt/wechat-server' });
const handler = createMcpHandler(() => {
  const mcp = new McpServer({ name: 'native-wechat-isolated-check', version: '0.1' });
  backend.register(mcp, z, action => async input => {
    try {
      const data = await action(input);
      return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
    } catch (error) {
      return { content: [{ type: 'text', text: error.message }], isError: true };
    }
  });
  return mcp;
});
const nodeHandler = toNodeHandler(handler);
const http = createServer(nodeHandler);
http.listen(0, '127.0.0.1');
await once(http, 'listening');
const client = new Client({ name: 'native-check', version: '1' });
try {
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${http.address().port}/mcp`)));
  const tools = (await client.listTools()).tools.map(tool => tool.name).sort();
  assert.equal(tools.length, 6);
  async function call(name, args = {}) {
    const response = await client.callTool({ name, arguments: args });
    assert.ok(!response.isError, 'Native tool returned an error');
    return response.structuredContent;
  }
  const directory = await call('wechat_native_list_groups');
  assert.ok(directory.groups.length > 0);
  const page = await call('wechat_native_read_messages', { conversation_id: 'filehelper', limit: 2 });
  assert.equal(page.messages.length, 2);
  assert.ok(page.messages.every(message => typeof message.message_id === 'string'));
  assert.equal(page.wechat_read_state_modified, false);
  const unreadGroup = directory.groups.find(group => group.native_session?.unread_count_raw > 0);
  assert.ok(unreadGroup, 'A real existing unread group is required for this check');
  const unread = await call('wechat_native_read_unread', { conversation_id: unreadGroup.conversation_id, limit: 1 });
  assert.equal(unread.index_matches_counter, true);
  assert.equal(unread.messages.length, 1);
  assert.equal(unread.messages[0].server_message_id, unread.native_first_unread_server_id);
  const consumer_id = `sdk_${randomUUID().replaceAll('-', '')}`;
  const identity = { conversation_id: 'filehelper', consumer_id };
  await call('wechat_native_start_consumer', { ...identity, mode: 'existing_local' });
  const batch = await call('wechat_native_poll', { ...identity, limit: 2 });
  assert.equal(batch.messages.length, 2);
  const replay = await call('wechat_native_poll', { ...identity, limit: 2 });
  assert.equal(replay.batch_id, batch.batch_id);
  assert.deepEqual(replay.messages, batch.messages);
  const ack = await call('wechat_native_ack', { ...identity, batch_id: batch.batch_id });
  assert.equal(ack.acknowledged, true);
  console.log(JSON.stringify({ status: 'isolated_native_mcp_check_passed', tools,
    nativeGroupCount: directory.groups.length, filehelperMessages: page.messages.length,
    nativeUnreadFirstPointerVerified: true, pendingBatchReplayVerified: true, ackVerified: true,
    actualDotCall: false, publicMcpChanged: false, newMessagesSent: 0, uiActions: 0 }));
} finally {
  await client.close();
  http.close();
  await handler.close();
}
