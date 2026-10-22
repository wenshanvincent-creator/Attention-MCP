// Focused verification of new contact lookup and its keyset cursor; no sends.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire('/runtime/package.json');
const {Client,StreamableHTTPClientTransport}=require('@modelcontextprotocol/client');
const client=new Client({name:'native-contact-lookup',version:'1'});
try{
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:4321/mcp')));
  const tools=(await client.listTools()).tools;
  assert.equal(tools.length,17);
  const call=async(name,args={})=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r));return r.structuredContent;};
  const xia=await call('wechat_native_list_contacts',{query:'夏成英'});
  assert.equal(xia.contacts.length,1);
  assert.equal(xia.contacts[0].contact_id,'wxid_1lq98ausobxb22');
  assert.equal(xia.contacts[0].send_recipient_id,'xia-chengying');
  const first=await call('wechat_native_list_contacts',{limit:2});
  assert.ok(first.next_cursor);
  const next=await call('wechat_native_list_contacts',{limit:2,cursor:first.next_cursor});
  assert.ok(!next.contacts.some(c=>first.contacts.some(p=>p.contact_id===c.contact_id)));
  const wrong=await client.callTool({name:'wechat_native_list_contacts',arguments:{query:'other',cursor:first.next_cursor}});
  assert.equal(wrong.isError,true);
  const enrolled=await call('wechat_list_conversations');
  assert.ok(enrolled.conversations.some(c=>c.id==='xia-chengying'&&c.name==='夏成英'));
  console.log(JSON.stringify({tools:tools.length,readTools:tools.filter(t=>t.annotations?.readOnlyHint).length,
    exactContact:xia.contacts[0],pagingDisjoint:true,cursorQueryBinding:true,sendRegistryVerified:true,newMessagesSent:0},null,2));
}finally{await client.close();}
