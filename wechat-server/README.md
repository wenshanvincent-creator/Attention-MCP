# 服务器独立运行微信：试验部署

**当前已按 Vincent 要求暂停，等待服务器升级。** 微信容器及专属 MCP/隧道均已停止，相关 systemd 开机启动已禁用；原代码和私有数据保留，Attention/Weiwei继续运行。[暂停检查点与恢复步骤](../WECHAT-PAUSED-CHECKPOINT.md) 是当前状态的权威记录。以下内容保留各历史阶段成果，不能当作当前在线或新机 dot 原生验收通过。

**新项目：[微信结构化数据接口](structured-data/PROJECT.md)。** 原生数据库已验证群目录、消息分页、服务器客户端未读索引和独立增量进度；两个新增同文消息保留不同原生 ID。修复后一小时观察已通过，服务器 0.4.0 已上线且 16 工具验证成功；现有 dot 插件的原生工具刷新与真实调用仍待最后确认。以下 0.3.0 成果采用界面截图及界面发送，不能作为原生数据接口的验证。新原生接口范围见 [0.4.0 发布说明](structured-data/RELEASE-0.4.0.md)。

目标：电脑关机后，Linux 服务器仍能保持微信在线并执行已授权的消息任务，最终接入 dot。

原有界面阶段成果（2026-10-17）：Linux 微信 4.1.13.26 及 MCP 0.3.0 已通过独立私有连接接入 dot，平台显示五个读取、五个写入工具。dot 实际调用会话列表、拉拉好甜群可见页及 phage 已有发送收据均成功。新立即发送、服务器定时发送和好友发送的三条消息均由 Vincent 确认各收到一次。原文件传输助手的两组五条、一小时观察及重建验证也已通过。本机 Windows Hook 停用，自动回复关闭；结构化接口项目继续推进，原有发送模块保留。

## 已检查的服务器

- Ubuntu 24.04 x86_64，1 核，1967 MiB 内存。
- 检查时可用约 1417 MiB，交换空间 1023 MiB，磁盘可用约 44 GiB。
- 已有 Attention、Weiwei 服务。微信独立部署在 `/opt/wechat-server`。
- Docker 已安装。Windows 的 DLL Hook 不能直接部署到这里。

## 选择的第一阶段

使用 [nickrunning/wechat-selkies](https://github.com/nickrunning/wechat-selkies) 的微信精简镜像：官方 Linux 微信在服务器虚拟桌面运行，通过浏览器扫码；浏览器退出或电脑关机不等于服务器进程退出。

公开镜像 `minimal` 已解析为固定 OCI 索引摘要：

`sha256:aefb35f900b3c821ae38830e88053d19a860e5be6960e25e2999de28d8e35d15`

其中 amd64 镜像摘要：

`sha256:81cada21028b9e57699fa2dfcb034b59722100f9d13e0c477affb006af855230`

压缩层总量约 1.50 GB。固定摘要保证试验版本明确，不代表已经验证镜像内微信版本或实际兼容性。

`compose.yaml` 只启动桌面/微信。内存上限 1200 MiB、含交换上限 1600 MiB、CPU 上限 0.70。持久化部署使用 compose.persist.yaml，容器策略为 unless-stopped；重建后的登录仍需要手机确认，不能保证无人值守重新登录。

桌面只监听服务器回环地址 `127.0.0.1:3310`，使用 SSH 转发访问。无需新增公网管理端口。首次登录需要 Vincent 用手机扫描真实微信登录二维码，确认账号；不迁移本机登录凭据。

## 已完成部署与验证

1. 在允许安装部署依赖后，安装 Docker 并启动受限的桌面容器，测量资源及现有服务状态。
2. 手机扫码登录；记录实际 Linux 微信版本，验证关闭浏览器后客户端仍在线。
3. 对这一版本实测 Linux 可访问性/窗口自动化，只在文件传输助手验证精确“测试 → 收到”。Windows 偏移不复用。
4. 为受限工具增加持久化任务记录：明确北京时间、收件人和原文；发送结果不确定时不盲目重试，重启后不重复发送。
5. 多轮真实发送、至少一小时无人桌面连接观察、重启会话保持均通过后，通过独立 MCP/官方隧道接 dot。

当前 MCP 0.3.0 提供十个工具：原四个文件传输助手工具，以及 wechat_list_conversations、wechat_read_group、wechat_send_message、wechat_schedule_message、wechat_message_status、wechat_cancel_message。群读取、好友原文发送及服务器单次定时发送已通过独立真实测试，三条发送均由 Vincent 确认各收到一次。过期的 phage 提醒不补发。

## 调研取舍

- [WeChat-AI](https://github.com/ChisBread/wechat-ai) 包含桌面、数据库读取和 MCP，但默认栈包含 OCR/YOLO/PyTorch，原始编排还启用 privileged，不能直接照搬到这台共享的 2GB 服务器。
- [wechatcopilot](https://github.com/gih10012/wechatcopilot) 提供无显示器运行和 MCP，但项目自己声明尚无客户端版本通过完整兼容与重启验收。可参考其任务幂等设计，不能据此承诺稳定。
- [weixin-mcp](https://github.com/bkmashiro/weixin-mcp) 是官方机器人接口，不等于用个人账号读取已有班级群或给现有好友主动发信，不能替代本任务。

Vincent 已明确允许安装 Docker 并启动微信试验环境，这项部署不再等待重复审批。

## 当前受限自动回复试验

已完成两组各五条及重建后单条回复验证；一小时观察持续 3600.548 秒，零错误并正常清理。浏览器关闭后仍能工作。已接入 dot，当前自动回复关闭。

辅助功能组件已批准并安装，但当前微信没有注册 AT-SPI 控件。候选运行时使用已有 X11、Pillow 和剪贴板，在人工核对过的文件传输助手标题及固定窗口范围内，只处理新出现的精确“测试”，回复“收到”。切换标题、移动窗口、错误或发送结果不确定时停止；每轮最多五条，发送前写入持久化记录，不自动重试。它目前仍是受限试验，不能推广为任意联系人发送。

当前轮次、服务器日志路径、截止时间和用户确认状态以 server-plan.json 为准。filehelper-runtime.py 的 probe 模式只复制核对最新气泡；run 模式才允许在有界轮次内回复。停止方式是在容器内创建 /config/attention-filehelper/stop-runtime 并等待 cleanup_complete。不要重复启动活跃轮次或重用轮次名称。

脚本和已批准的辅助功能组件现已固化在持久化镜像中，运行时路径为 /opt/attention-filehelper/filehelper-runtime.py。配置、身份核对和发送记录保存在 profile 挂载目录。重建后须重新核对微信进程及文件传输助手窗口。

独立服务 wechat-mcp 只监听服务器 127.0.0.1:4321；wechat-tunnel 使用官方私有隧道，无新增公网入口。隧道健康端口为 127.0.0.1:4322。已有 Attention/Weiwei 服务和密钥保持原样；新隧道只读引用原加密运行凭据。dot 验证截图和具体标识见 evidence/dot-connected-20261017.png、server-plan.json。

## 群读取、好友和定时发送扩展

本阶段进度见 extension-plan.json。conversation-driver.py 只操作登记过的会话，用搜索结果头像及文字图像核对唯一结果，再核对会话标题；读/发完成后恢复文件传输助手。读取返回当前可见页图片，不承诺完整历史或全部未读。拉拉好甜群已用 Vincent 新发的一条消息核对成功。当前登记拉拉好甜、phage 和文件传输助手；新会话须先核实登记。

message-queue.mjs 将单次任务和发送声明持久保存；同操作ID不能改变原文/收件人，发送声明后中断会标为 uncertain 而不重发，过期和取消的任务不发送。它只用于 Linux 服务器，目录 fsync 在 Windows 上不受支持。conversation-tools.mjs 已导入现有 MCP，服务内定时队列持续运行；任务在 /opt/wechat-server/mcp-state/messages。pending 只代表排队，sent 表示实际看到本人消息出现在正确会话，不代表对方已读。

run-send-validation.mjs 和 run-authorized-send.mjs 是本次一次性验证入口，不能重新运行来补发；正式部署后通过同一个 MCP 服务操作队列。wait-mcp-ready.mjs 作为 systemd ExecStartPost，确保私有连接在 HTTP 就绪后启动，避免启动时缓存失败的工具目录。升级前的 0.2.0 入口保留为 /opt/wechat-server/mcp-server.0.2.0.backup.mjs。新版只读部署检查为 check-extension.mjs；dot 真实验证结果见 extension-plan.json、evidence/dot-extension-verified-20261017.png。本次 dot 验证没有新增发送。
