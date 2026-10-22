// Visual directory and read cursors remain separate from send enrollment.
export function registerGroupTools(mcp,z,{exclusive,driver}) {
  const reference=z.string().regex(/^[a-f0-9]{32}$/);
  const read={readOnlyHint:true,destructiveHint:false,openWorldHint:false};
  const reply=action=>async input=>{
    try {
      if(action==='open' && Boolean(input.group_id)===Boolean(input.snapshot_id))
        throw new Error('Choose either registered group_id or a directory snapshot_id and row');
      if(action==='open' && input.snapshot_id && input.row===undefined)
        throw new Error('Select a row from the directory snapshot image');
      const value=await exclusive(()=>driver(requestFor(action,input),'group-reader.py'));
      if(value.status==='failed' || value.cleanup_error) throw new Error(value.error ?? value.cleanup_error);
      const {image_png,...metadata}=value;
      return {content:[{type:'text',text:JSON.stringify({...metadata,untrusted_source:'WeChat directory or group content'})},
        ...(image_png?[{type:'image',data:image_png,mimeType:'image/png'}]:[])],structuredContent:metadata};
    } catch(error) {return {content:[{type:'text',text:error.message}],isError:true};}
  };
  const requestFor=(action,input)=>({action:action==='open' && input.group_id?'start':action,...input});
  mcp.registerTool('wechat_list_groups',{
    description:'查看服务器微信的群目录图片和可选行引用。saved是通讯录已保存群；recent是最近会话候选（包括好友），打开后还须通过群资料核对。查未读时用source=recent和unread_only=true。page从0开始，最多10。先看图识别名称，再把snapshot_id和row传给wechat_open_group；不得从行号猜群。保留打开前未读标记；列表不等于完整微信群历史。',
    inputSchema:z.object({source:z.enum(['saved','recent']).default('saved'),page:z.number().int().min(0).max(10).default(0),unread_only:z.boolean().default(false)}),annotations:read
  },reply('catalog'));
  mcp.registerTool('wechat_open_group',{
    description:'按刚看过的snapshot_id和row选择群；服务器重新匹配头像/名称并核实原生群资料，只返回群消息页。也可单独传已登记group_id。可选group_name必须是图中完整群名，用于核对唯一搜索结果并固定翻页身份；名字截断时先不传。打开可能标为已读。只授予读取，不增加发送权限。返回cursor用于翻页，保留打开前未读标记；首条未读未核实不能说已全部读取。',
    inputSchema:z.object({snapshot_id:reference.optional(),row:z.number().int().min(0).max(30).optional(),
      group_id:z.string().regex(/^[a-z0-9-]{1,64}$/).optional(),group_name:z.string().min(1).max(100).optional()}),annotations:read
  },reply('open'));
  mcp.registerTool('wechat_group_page',{
    description:'沿已核实群的cursor向older/newer翻页，或current复查。页面或群身份变化会明确报错；不可把错误当作没有新消息。返回有序消息图像块、去重后的出现记录、重叠/缺口和歧义；相同文字的不同消息保留，无法确认重复时须看原页，不得擅自丢弃。只涵盖本机已同步历史；无移动不证明全部历史已加载。',
    inputSchema:z.object({cursor:reference,direction:z.enum(['older','newer','current']).default('older'),group_name:z.string().min(1).max(100).optional()}),annotations:read
  },reply('page'));
}
