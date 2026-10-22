# 原生好友目录扩展（2026-10-18）

Vincent指出好友“夏成英”无法在群目录中找到，并要求加入好友。原生contact.db已有唯一精确昵称记录；问题是之前只提供群目录。

已实现wechat_native_list_contacts：query匹配昵称/备注/微信号/稳定原生ID，limit及next_cursor键集分页。只返回本机原生普通联系人候选(local_type1、verify_flag0、delete_flag0)，保留原始标志，不把它当作完整同步通讯录或当前好友关系证明。目录权限不授予好友历史读取、任意好友发送或自动登记。

夏成英：contact_id wxid_1lq98ausobxb22，send_recipient_id xia-chengying。通过唯一原生名字记录、实际唯一搜索头像/文字模板、选中标题及原有身份校验再次打开核对后登记，未声称完成profile-card微信号核验。phage既有登记补充原生ID映射。未读取私聊历史/发送消息，视图恢复文件传输助手。实际dot既有wechat_list_conversations已返回xia-chengying。

MCP0.4.2-local已部署，仅正常重启MCP，微信未重登，私有隧道不变。新工具总17（9read/8write）。重点SDK检查通过：唯一夏成英匹配且send_enrolled=true、2+2目录页不重叠、查询绑定游标、旧登记保留。没有消息测试或新发送。旧资源观察按用户不再测试方向停止，状态明确记录在计划升级前停止，不算一小时通过。

下一步：将新增只读好友目录工具刷新到现有dot插件；这是新的联系人目录访问范围，浏览器规则需要当场确认。已登记夏成英可由现有工具使用，不依赖新工具刷新。当前缓存联系人目录尚未在dot工具元数据中公布，不把本地SDK检查说成dot调用。


已接入：Vincent当场确认允许刷新后，实际刷新原插件，ChatGPT页面已列出17工具（Write8/Read9）并显示wechat_native_list_contacts。页面证据evidence/contacts-published.png。当前旧聊天可能需新对话加载新增工具；夏成英登记已经由真实dot原有工具查到，不依赖新增目录工具的快照。没有新增发送或重登微信。
