# 微信文件传输助手 MCP 测试版

本机接口已实现并验证了 `tools/call → wechat_status`。尚未接入 dot，目前服务已停止：微信在长时间测试中再次崩溃。

最新候选修复已移除任务返回位置 Hook，改为提交微信原生拥有的消息任务，并增加引用释放。离线范围与资源生命周期回归已通过；真实微信、锁屏发送和一小时稳定性均待复测，不能据此启用长期发送。电脑上当前没有检测到运行中的微信，等待用户打开登录。

工具范围：

- `wechat_status`：当前 Hook 心跳、计数及尚未完成的验证。
- `wechat_filehelper_test_events`：只返回本轮“测试”和“收到”的验证事件。
- `wechat_arm_filehelper_test`：现有未消耗的有界会话，最多五次回复；不会启动或重启微信 Hook。
- `wechat_stop_test`：正常停止现有 Hook，不退出微信。

不提供好友、群聊读取或任意发送。原生发送函数返回不代表实际投递。

从 Attention 根目录运行 `node wechat-hook-mcp/server.mjs`，监听 `127.0.0.1:4321/mcp`。复用 `attention-agent/node_modules` 已安装的 MCP SDK；不要为本接口修改 Attention 邮箱应用。

连接前须先修复本次微信异常。未来通过单独的官方 Secure MCP Tunnel 接入；不复用或修改已有 Attention/Weiwei 隧道。当前服务仅绑定本机，不应直接映射到公网。测试 Hook 仍有原生资源持有待完善，不适合无限运行。
