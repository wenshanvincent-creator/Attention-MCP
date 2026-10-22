// Production post-upgrade calls: native reads/progress and existing receipts.
// Never invoke the GUI reader, sender, scheduler or automatic reply controls.
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const require = createRequire('/opt/attention/package.json');
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const client = new Client({ name: 'wechat-native-release-check', version: '0.4.0' });
try {
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:4321/mcp')));
  const tools = (await client.listTools()).tools;
  const expected = ['wechat_status', 'wechat_test_events', 'wechat_arm_filehelper_test', 'wechat_stop_test',
    'wechat_list_conversations', 'wechat_read_group', 'wechat_send_message', 'wechat_schedule_message',
    'wechat_message_status', 'wechat_cancel_message', 'wechat_native_list_groups', 'wechat_native_read_messages',
    'wechat_native_read_unread', 'wechat_native_start_consumer', 'wechat_native_poll', 'wechat_native_ack'];
  assert.deepEqual(tools.map(tool => tool.name).sort(), expected.sort());
  assert.equal(tools.filter(tool => tool.annotations?.readOnlyHint === true).length, 8);
  async function call(name, args = {}) {
    const response = await client.callTool({ name, arguments: args });
    assert.ok(!response.isError, `${name} returned an error`);
    return response.structuredContent;
  }
  const status = await call('wechat_status');
  assert.equal(status.mcpVersion, '0.4.0');
  assert.equal(status.readBackend, 'authenticated_native_sqlite_memory');
  assert.equal(status.sendBackend, 'linux_x11_clipboard');
  assert.equal(status.desktop.ready, true);
  assert.equal(status.automaticReplyActive, false);
  assert.equal(status.nativeValidation.stability.status, 'observation_complete');
  assert.equal(status.nativeValidation.stability.errors, 0);
  const directory = await call('wechat_native_list_groups');
  assert.ok(directory.groups.length > 0);
  assert.equal(new Set(directory.groups.map(group => group.conversation_id)).size, directory.groups.length);
  const first = await call('wechat_native_read_messages', { conversation_id: 'filehelper', limit: 2 });
  assert.equal(first.messages.length, 2);
  const second = await call('wechat_native_read_messages', { conversation_id: 'filehelper', limit: 2, cursor: first.next_cursor });
  assert.equal(second.messages.length, 2);
  assert.ok(!second.messages.some(message => first.messages.some(prior => prior.message_id === message.message_id)));
  const unreadGroup = directory.groups.find(group => group.native_session?.unread_count_raw > 0)
    ?? directory.groups.find(group => group.native_session) ?? directory.groups[0];
  const unread = await call('wechat_native_read_unread', { conversation_id: unreadGroup.conversation_id, limit: 1 });
  assert.equal(unread.wechat_read_state_modified, false);
  if (unread.first_pointer_present_in_index && unread.messages.length) {
    assert.equal(unread.messages[0].server_message_id, unread.native_first_unread_server_id);
  } else if (unread.first_pointer_present_in_index && unread.native_unread_count > 0) {
    assert.ok([...unread.missing_server_ids, ...unread.ambiguous_server_ids].includes(unread.native_first_unread_server_id));
  }
  const identity = { conversation_id: 'filehelper', consumer_id: `release_${randomUUID().replaceAll('-', '')}` };
  await call('wechat_native_start_consumer', { ...identity, mode: 'existing_local' });
  const batch = await call('wechat_native_poll', { ...identity, limit: 2 });
  const replay = await call('wechat_native_poll', { ...identity, limit: 2 });
  assert.equal(batch.messages.length, 2);
  assert.equal(replay.batch_id, batch.batch_id);
  assert.deepEqual(replay.messages, batch.messages);
  assert.equal((await call('wechat_native_ack', { ...identity, batch_id: batch.batch_id })).acknowledged, true);
  const enrolled = await call('wechat_list_conversations');
  assert.deepEqual(enrolled.conversations.map(item => item.id).sort(), ['filehelper', 'lala-haotian', 'phage']);
  const receipt = await call('wechat_message_status', { operation_id: 'phage-astrill-question-1017' });
  assert.equal(receipt.status, 'sent');
  assert.equal(receipt.visible_in_conversation, true);
  console.log(JSON.stringify({ status: 'native_release_sdk_verified', version: status.mcpVersion,
    tools: tools.map(tool => tool.name).sort(), readTools: 8, writeTools: 8,
    nativeGroupCount: directory.groups.length, nativePagingVerified: true, nativeUnreadCallVerified: true,
    nativeUnreadIndexConsistent: unread.index_matches_counter,
    nativeUnreadFirstPointerResolved: unread.messages[0]?.server_message_id === unread.native_first_unread_server_id,
    nativeUnreadMissingRows: unread.missing_server_ids.length, nativeUnreadAmbiguousRows: unread.ambiguous_server_ids.length,
    consumerReplayAndAckVerified: true, existingSendReceiptPreserved: true,
    actualDotCall: false, newMessagesSent: 0, guiReadActions: 0 }));
} finally {
  await client.close();
}
