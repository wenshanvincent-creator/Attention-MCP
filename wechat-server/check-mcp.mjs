import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire('/opt/attention/package.json');
const { Client, StreamableHTTPClientTransport }=require('@modelcontextprotocol/client');
const client=new Client({name:'wechat-deployment-check',version:'1'});
try {
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:4321/mcp')));
  const names=(await client.listTools()).tools.map(t=>t.name).sort();
  assert.deepEqual(names,['wechat_arm_filehelper_test','wechat_status','wechat_stop_test','wechat_test_events']);
  const checkedCall=async(name,args={})=>{
    const result=await client.callTool({name,arguments:args});
    assert.ok(!result.isError,JSON.stringify(result));
    return result.structuredContent;
  };
  const status=await checkedCall('wechat_status');
  assert.equal(status.desktop.ready,true);
  assert.equal(status.automaticReplyActive,false);
  assert.equal(status.validation.firstGroup.confirmedReplies,5);
  assert.equal(status.validation.secondGroup.confirmedReplies,5);
  assert.equal(status.validation.fullHour.passed,true);
  assert.equal(status.validation.persistentRebuild.confirmedReplyAfterRebuild,1);
  assert.equal(status.capabilities.classGroupReading,false);
  assert.equal(status.capabilities.friendMessaging,false);
  const events=await checkedCall('wechat_test_events',{limit:5});
  console.log(JSON.stringify({tools:names,status,events}));
  if(process.argv.includes('--control')) {
    const args={operation_id:'deployment-control-check-1',max_replies:1,duration_seconds:60};
    const first=await checkedCall('wechat_arm_filehelper_test',args);
    assert.equal(first.armed,true);
    const repeat=await checkedCall('wechat_arm_filehelper_test',args);
    assert.equal(repeat.reused,true);
    assert.equal(repeat.round.round,first.round.round);
    const stopped=await checkedCall('wechat_stop_test');
    assert.equal(stopped.round.cleanup_complete,true);
    assert.equal(stopped.round.send_attempts,0);
    console.log(JSON.stringify({control:{armed:true,sameOperationReused:true,cleanupComplete:true,sendAttempts:0}}));
  }
} finally {await client.close();}
