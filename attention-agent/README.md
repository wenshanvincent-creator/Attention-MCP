# Attention

Vincent 的消息助手：读取学校邮箱、yeah.net 和 Gmail，整理需要做的事和值得看的消息，把明确任务写入 Todoist。

支持 Windows 本机运行和 Linux 持续在线部署。可以让 Dot 通过 MCP 负责整理，也可以独立调用云端模型。演示内容完全虚构，不调用模型或外部待办。

## 当前云端运行

2026-10-15 已迁移至 Ubuntu 24.04 服务器：数据库、邮箱授权和 Todoist 授权已保留，继续使用原私有 MCP Tunnel。已通过真实 MCP 调用验证学校邮箱、yeah.net 收信、Todoist 项目读取及同步检查；同步没有错误、没有新建测试待办。

电脑关闭不影响服务器上的 Attention，检查时间由 Dot 中的定时任务决定。Gmail 和 ManageBac 继续使用 Dot 自己的连接与云端浏览器。双击 **启动 Attention.cmd** 会通过 SSH 打开云端面板；本机旧数据库保留作迁移前备份，不再接收新任务。运行维护见 [deploy/README.md](deploy/README.md)。

以下“开始使用”介绍尚未迁移时的 Windows 本机配置。云端凭据通过部署更新，面板只显示配置状态。

## 给 Dot 使用

已提供 9 个 MCP 工具，支持 stdio 和带密钥的本机 Streamable HTTP。Dot 负责读 Gmail 和分析，Attention 补读网易邮箱、保存进度与证据，并同步 Todoist；这条路径不需要 AI Gateway 密钥。原有本机面板保留。

接入方法、客户端配置和 Dot 工作说明见 [DOT-MCP.md](DOT-MCP.md)。云端 Dot 需要私有 MCP Tunnel，不能直接填写本机地址。

## 开始使用

双击本目录的 **启动 Attention.cmd**，打开 [本机面板](http://127.0.0.1:4318)。再次双击复用已经运行的程序，当前不设置开机启动。

点击“看看演示”先体验结果。进入“连接与设置”后：

1. 学校邮箱：填写完整地址、专用客户端授权码，确认账号提供的收信服务器，勾选启用。默认 `imap.qiye.163.com:993`，以账号自身客户端配置为准。
2. yeah.net：填写完整地址和专用授权码。默认 `imap.yeah.net:993`。在网页版设置 → POP3/SMTP/IMAP，或邮箱大师的第三方登录管理中生成授权码。[网易说明](https://help.mail.yeah.net/faq.do?categoryID=90&m=list)
3. Gmail：在 Google Cloud 启用 Gmail API，配置个人 OAuth 应用，创建“桌面应用”客户端，把下载文件中的 `client_id`、`client_secret` 填入面板。点击“保存并连接 Gmail”完成只读授权，再启用账号。[Google 设置说明](https://developers.google.com/workspace/gmail/api/quickstart/nodejs)
4. 云端整理：填写 AI Gateway 密钥，确认允许向云端发送邮件正文，再启用整理。[模型服务](https://vercel.com/ai-gateway)
5. Todoist：设置 → 集成 → 开发者取得 API Token，填入面板，勾选自动写入任务。项目 ID 留空表示收件箱，也可点击查看项目 ID。
6. **确认时区**：初始为 `America/New_York`；学校日期以北京时间为准时改为 `Asia/Shanghai`。只有日期的任务不会被程序补上具体时刻。
7. 保存，点击“现在检查”。确认一次真实检查成功后，再启用定时检查。

凭据不需要发到聊天里，用 Windows 当前用户 DPAPI 加密保存在 `.attention/credentials.dpapi`，页面只返回是否已填写。迁移电脑或更换 Windows 用户需要重新授权。邮件正文和处理结果保存在本机 SQLite；`.attention/` 和运行日志被 Git 忽略。

Gmail 使用 `gmail.readonly`。个人 OAuth 应用处于 Testing 状态时，邮件授权及刷新令牌通常 7 天失效；长期运行需要正确设置应用发布状态。失效会显示读取失败，不能当作没有新邮件。[Google 说明](https://support.google.com/cloud/answer/15549945?hl=en)

## 日常使用

- **需要做的事**：明确任务；成功同步后显示 Todoist 链接。在 Todoist 完成后，下次检查会同步本机状态。
- **值得看的消息**：与你的学校、项目和兴趣有关，但无需变成任务。
- **需要确认**：附件要求、含糊日期、同名但关系不明确的任务。修改名称和截止日期后确认，才加入待办。
- 每项内容保留原文和来源。IMAP 来源打开邮箱首页，可按主题检索；Gmail 保留消息链接。
- 右侧显示每个来源最后成功检查时间。失败显示错误，积压显示待补读。

定时检查默认关闭，开启后默认每 30 分钟检查。摘要在本机面板查看，当前没有手机推送或每天两次的桌面通知。每次默认最多整理 30 封，每天最多尝试整理 200 封；失败尝试也计入限制，防止失败后无限调用。数量限制不是美元费用上限，费用取决于模型和正文长度。

## 当前范围

学校和 yeah.net 只读取收件箱；Gmail 读取接收邮件，排除已发、草稿、垃圾邮件和回收站。首次默认回看 14 天；IMAP 后续按 UID 补读，Gmail 使用分页及时间重叠补读。过滤到其他 IMAP 文件夹的邮件尚未覆盖。

IMAP 初次收信仍使用 256 KiB 原文 / 8000 字正文预览。`attention_get_message` 遇到截断的已启用 IMAP 邮件，会按需只读获取完整文字 MIME 部分，不下载附件；成功后保存完整正文并清除该邮件的缓存截断标记，保留分类和待办。默认每页 16000 字，按 `nextOffset` 继续，各页 `sha256` 一致；`sourceTruncated` 表示来源是否仍不完整，`bodyComplete` 表示当前响应是否含整篇正文。单次文字部分上限 2MiB，超限或失败明确报错；HTML图片和排版不属于文字正文，Gmail截断仍通过Gmail连接处理。此功能按需读取，不代表全部历史正文已回填。

附件先用 `attention_list_attachments` 获取实时 MIME 目录，再用 `attention_read_attachment` 按 `attachmentId` 读取，目录不受预览上限影响。文本 PDF、DOCX、文本/CSV/ICS 支持文字分页；PNG/JPEG/GIF/WebP 返回实际图像内容。单附件上限 20MiB，图片上限 5MiB；扫描 PDF 不自动 OCR，旧版 Word、压缩包等格式会明确报不支持。PDF/DOCX 在独立解析进程中运行，限制堆内存与时间；同一进程一次只读取一个附件，文字翻页复用最近两份结果。

相同 Message-ID 的通知跨邮箱合并。不同邮件中的同一义务由模型提出已有任务关联；同名但关联不明确的任务需要人确认，不能保证所有语义重复自动识别。模型仍可能遗漏或误判，开始使用时应抽查真实邮件。

ManageBac、微信和抖音尚未接入。程序不发送、删除或标记已读邮件。Todoist 写入遵循面板开关，使用持久化待发送记录和同一请求标识重试。已完成或已删除的外部任务不会自动重建；创建回应丢失时先恢复原请求，再更新后来的变化。

## 开发与停止

需要 Node.js 24，依赖已经安装。在本目录运行：

```powershell
npm start
npm run typecheck
npm test
npm run build
```

`npm start` 前台运行，Ctrl+C 停止。双击启动器后台运行时，可在面板左下角点击“停止助手”。关闭浏览器只关闭面板，后台程序继续运行。

常规入口是本机面板和受控的检查流程。Eve 项目提供同一 `check_mail` 工具，可用 `npm run agent:dev` 进入额外的对话式入口；默认通用文件和命令工具已关闭。这个对话入口需要单独配置模型授权，日常不需要启动它。

`src/mail.ts` 负责读取，`classifier.ts` 负责云端理解，`engine.ts` 负责证据校验和任务协调，`todoist.ts` 负责外部接口，`store.ts` 保存进度和待发送记录，`server.ts` 提供本机面板。自动整理模型没有工具执行权限。

## 验证范围

类型检查、Eve 构建和 9 个针对实际风险的测试通过：跨邮箱去重与重启恢复、模型输出不完整时不丢信、日期校验、日期变更、已完成任务、附件与同名任务、丢失回应后的幂等重试、Gmail MIME 读取、Windows 凭据加密往返。浏览器已检查演示、设置保存、停止助手；后台启动器已实际运行。

真实邮箱授权、实际模型分类质量、真实 Todoist 写入、长期运行与休眠恢复仍需接通账号后验证。
