# Attention MCP source archive

Private source snapshot of Vincent's Attention integrations, prepared 2026-10-22.

| Component | Contents | Current state |
| --- | --- | --- |
| `attention-agent/` | School/IMAP mail, attachment parsing, Todoist, Douyin read tools, MCP/HTTP entrypoints, tests, deployment templates | Active cloud deployment; attachment SDK verification passed, dot tool list refreshed |
| `wechat-local/` | Local Linux/Docker MCP 0.4.3 adaptation, frozen source, native structured readers and deployment scripts | Paused at user request; do not start automatically |
| `wechat-server/` | Linux server MCP, native database interface, X11 sending and durable queue | Historical server implementation; paused |
| `wechat-hook-mcp/` | Windows Hook prototype MCP | Experimental, disabled |
| `work/weixin-4.1.15.13-hook/` | Authored Windows analysis/probe code supporting the prototype | Historical; not a production backend |

## Scope

This is a source-only archive. Credentials, SSH keys, login profiles, mailbox/chat databases, private runtime state, message receipts, binaries, screenshots, course material and third-party repository checkouts are excluded. Existing development directories and running services were not moved or restarted for this upload.

Install Attention's pinned dependencies with `cd attention-agent && npm ci` on Node 24. See component READMEs for setup. Their historical deployment paths, test scripts and prerequisites are preserved; this archive is not a one-command deployment. A fresh WeChat installation needs a separate login and empty state initialization; do not replay historical send tests. Only reading is native structured data; WeChat sends still use the verified X11 path.

This archive does not include source for unrelated plugins (Gmail, Drive, ManageBac, etc.) or other projects. `source-manifest.json` records the exact included paths and hashes. Local source of truth remains the original sibling project directories; this GitHub repository is a snapshot and is not automatically synchronized.

## Verification limits (2026-10-22)

Attachment success alone does not establish complete email bodies. Version 0.2.1 now fills truncated enabled-IMAP bodies on demand using only text MIME parts (2MiB limit) and returns character pagination via `nextOffset`. A school message was verified through the live cloud connection at 9478 characters; separate SDK checks verified school and yeah long bodies and an attachment-heavy message. Collection still starts with a 256KiB raw / 8000-character preview. This is not an all-history body backfill. Follow `sourceTruncated`, `bodyComplete` and pagination; Gmail truncation still uses the Gmail connection.

The server SDK verified one DOCX, one JPEG and one 53-page PDF. Vincent additionally reported testing four school-mail attachments through dot. These are sample checks, not a backfill of all historical attachments. Future summaries may use `attention_list_attachments` followed by `attention_read_attachment` and continue with `nextOffset` as needed; report unsupported formats, scans, limits or failures explicitly.
