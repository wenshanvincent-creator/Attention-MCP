# Attention 云端运行

## 打开面板

在原电脑双击 `启动 Attention.cmd`。检测到本机 `.attention/deploy/cloud.json` 后，启动器会建立 SSH 转发，再打开 `http://127.0.0.1:4318`。这个地址展示服务器上的数据，不再启动旧的本机服务。关闭电脑只会断开面板转发，服务器上的私有 MCP 连接继续运行。

Dot 继续使用原 Attention 插件；迁移没有更换 tunnel ID。定时检查是否启用及何时执行，仍需在 Dot 中确认。本机的 `Connect Dot.cmd` 在云端模式下不会再启动第二条连接。

## 服务器结构

| 位置 | 内容 |
| --- | --- |
| `/opt/attention` | Node.js 应用、依赖和部署文件 |
| `/var/lib/attention/attention.sqlite` | 邮件、分类、待办、处理进度、去重映射和同步 outbox |
| `/etc/attention/tunnel.yaml` | 私有 tunnel 配置，仅引用运行时密钥 |
| `/etc/credstore.encrypted/attention-secrets.json` | systemd 主机密钥加密的邮箱及 Todoist 凭据 |
| `/etc/credstore.encrypted/attention-tunnel-key` | systemd 主机密钥加密的 OpenAI 运行密钥 |

服务由独立的 `attention` 用户运行。`attention.service` 提供仅监听 `127.0.0.1:4318` 的面板；`attention-tunnel.service` 主动连接 OpenAI，并运行 stdio MCP。连接状态仅监听 `127.0.0.1:4319`。两个服务已设置开机启动与失败重启。

systemd 在启动时解密凭据，`ServiceSecretStore` 从 `CREDENTIALS_DIRECTORY` 读取。面板不能覆盖服务器凭据。加密使用主机密钥；仅复制加密文件到另一台服务器不能恢复凭据，因此原电脑的 DPAPI 凭据和私钥暂时保留。

当前服务器访问 yeah.net 时，默认地址族连接超时；强制 IPv4 后登录和收件箱读取正常。部署单元设置 `ATTENTION_IMAP_FAMILY=4`，仍使用原域名和正常 TLS 证书校验。Windows 本机未设置此变量时保留原连接行为。

## 日常检查

在服务器 SSH 会话中执行：

```sh
systemctl is-active attention attention-tunnel
systemctl is-enabled attention attention-tunnel
curl -fsS http://127.0.0.1:4318/health
curl -fsS http://127.0.0.1:4319/readyz
curl -fsS http://127.0.0.1:4319/health/mcp
journalctl -u attention -u attention-tunnel -n 50 --no-pager
```

`readyz` 成功只证明本机运行就绪。还需要从 Dot 调用 `attention_status`，核对邮箱最后成功时间与错误，并分别验证真实采集和 Todoist 同步。迁移后的实测记录：学校收取 30 封，yeah.net 收取 1 封；Todoist 项目读取成功，同步 `failed=[]`、`written=0`。原有任务没有为测试而重复创建。学校首次历史补读和待整理消息仍交给 Dot 继续处理。

## 更新与恢复

应用代码更新到 `/opt/attention` 后，运行：

```sh
systemctl restart attention attention-tunnel
```

凭据更新需要通过 SSH 管道传输，并使用 `systemd-creds encrypt --with-key=host --name=attention-secrets.json` 或 `--name=control-plane-api-key` 重新加密对应凭据，再重启服务。不得把明文密钥放进命令参数、聊天、日志或 Git。

迁移前的本机数据库以及一致性快照保留在 `.attention/` 下。迁移后新邮件与任务以服务器数据库为准；不得把旧快照直接覆盖回正在使用的云端数据库。尚未配置定期异机备份；服务器重启后的自动恢复仅已检查 systemd 配置，未执行整机重启演练。
