# 本机微信原生接口迁移

**2026-10-18：Vincent已要求暂停整个微信接入，以后再继续。服务与专用隧道已停止，自动跟进PAUSED，数据和代码已备份。不要按下方历史运行记录自动恢复。** 最新恢复说明见 `../WECHAT-LOCAL-PAUSED-20261018.md`，私有备份清单见 `../attention-agent/.attention/wechat-local/paused-20261018/manifest.json`。

目标和当前进度见 `local-plan.json`，详细证据见 `TRANSFER-CHECKPOINT.md`。云端微信保持停止，Attention/Weiwei继续运行，Windows Hook保持禁用。电脑必须开机且不睡眠；锁屏连续性仍待实测。

## 当前实现

Docker Desktop/WSL2运行已冻结的Linux微信4.1.13.26镜像。私有数据和Node依赖已校验并恢复到独立Linux数据卷，原账号已在手机确认登录。桌面仅绑定127.0.0.1:13310，本地MCP仅绑定127.0.0.1:14321。

原生读取通过 `pid: service:desktop` 共享微信容器的PID空间，不共享宿主PID空间、不挂载Docker socket。群目录、消息ID、发送人、时间、正文、分页、原生未读索引和独立consumer进度来自认证后的原生数据库。发送仍通过已有严格身份校验的X11驱动，私有Unix桥连接本项目两个容器的X11环境，不开放TCP桌面控制端口。

## 实际验收

- 原生验收已通过：64个群、原账号和旧收据、2+2条互不重复分页、四个旧consumer的分库代连续性、未读计数和索引一致。
- 实际MCP SDK调用已通过：16工具发现、原生分页/未读、独立测试consumer的重放与ACK、原发送收据保留。SDK成功尚不代表dot已接入。
- 文件传输助手A/B两条新测试，Vincent均确认各收到一次。A发送后的复制菜单确认曾失败，队列仍保留uncertain，另有原生消息ID和用户确认；B有实际sent收据。禁止重放A/B或过期phage/GDC提醒。
- 菜单等待候选修复保留原有身份和菜单几何校验，只等待同一次菜单最多3秒，并避免无菜单时按Escape。实际回读已发B通过，尚需新的授权发送验证。
- 只读资源观察已启动；它不替代真实接收、锁屏发送、重启恢复或dot调用验收。

## 启动与恢复

`start-local.ps1` 是显式启动候选：Docker Desktop需已开启；复用已有卷和容器，必要时启动私有Unix桥，定位并验证当前微信窗口，然后启动MCP。不启动云端微信、隧道、旧测试或自动回复。此编排脚本目前仅通过语法检查，尚未执行重启验收；重登仍可能需要手机确认。

`prepare-native.py`、`prepare-mcp.py` 和 `prepare-desktop-runtime.py` 从冻结的 `source/` 生成本地适配层，不要修改冻结快照。私有凭据、归档及证据保存在 `attention-agent/.attention/wechat-local/`，不要复制到公开日志或提交中。

完成锁屏收发及资源观察后，再迁移原私有隧道并从dot真实调用验证。云端旧稳定性记录仅作历史，不能用于宣称本机已经稳定。

## 当前交付（按用户要求直接使用）

Vincent已明确不再重复迁移测试，锁屏、完整长时间观察和重启编排不再作为接入前置门槛，仍标为未验证。原私有隧道已经改为连接本机，实际dot插件状态调用返回0.4.1-local，实际任务查询返回本地B消息的sent/visible收据，没有新发送。用户刷新后，ChatGPT页面已实际列出16工具（8read/8write，含全部6个native工具），插件描述也已改为本机原生接口。

现有Codex聊天仍可能使用旧10工具快照；开一个新的dot聊天以加载刷新后的16工具。未宣称当前旧聊天已经执行native工具调用。日常保持Docker Desktop、微信容器、MCP和私有隧道运行，电脑开机且不睡眠。恢复编排候选见start-local.ps1，连接原隧道见connect-local-dot.ps1；不要运行历史发送脚本或启动云端微信。

好友目录扩展0.4.2-local：新增wechat_native_list_contacts，可按昵称/备注/微信号/原生ID搜索缓存联系人并分页，标准结构化JSON；目录不自动登记发送对象或开放私聊历史。夏成英已核对登记，发送IDxia-chengying，真实dot原有联系人列表已返回。用户授权刷新后，ChatGPT实际公布17工具（9read/8write）。见CONTACTS.md；本次未发送消息。
