// One-off repair for the nested HTML MIME parsing defect. No collection cursor,
// classification, tasks or Todoist changes; mailbox access is read-only.
import { backup } from "node:sqlite";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { ImapFlow } from "imapflow";
import type { ConnectionOptions } from "node:tls";
import { Store, dataDir } from "../src/store.js";
import { createSecretStore } from "../src/secrets.js";
import { parseMail } from "../src/mail.js";
import type { Mail } from "../src/domain.js";

const apply = process.argv.includes("--apply");
const store = new Store();
const secrets = createSecretStore();
await secrets.load();
if (!store.acquire()) throw new Error("Attention 正在工作，请稍后再修复");
const heartbeat = setInterval(() => store.renew(), 30_000);
try {
  if (apply) {
    const directory = resolve(dataDir, "backups");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const path = resolve(directory, `mail-body-${Date.now()}.sqlite`);
    await backup(store.db, path);
    console.log(JSON.stringify({ backup: path }));
  }
  let repaired = 0;
  let recoverable = 0;
  for (const account of store.settings().accounts.filter(a => a.enabled && a.kind === "imap")) {
    const rows = store.db.prepare(
      "SELECT data FROM mails WHERE json_extract(data,'$.accountId')=? AND length(trim(json_extract(data,'$.body')))=0",
    ).all(account.id) as { data: string }[];
    if (!rows.length) continue;
    const client = new ImapFlow({
      host: account.host, port: account.port, secure: true,
      tls: (process.env.ATTENTION_IMAP_FAMILY === "4" ? { family: 4 } : {}) as ConnectionOptions,
      auth: { user: account.email, pass: secrets.get(`${account.id}Password`) },
      logger: false, connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 30_000,
    });
    client.on("error", () => {});
    try {
      await client.connect();
      const lock = await client.getMailboxLock("INBOX", { readOnly: true });
      try {
        if (!client.mailbox) throw new Error("无法打开收件箱");
        const validity = String(client.mailbox.uidValidity);
        const prefix = `${account.id}:${account.email}:${validity}:`;
        for (const row of rows) {
          const original: Mail = JSON.parse(row.data);
          if (!original.id.startsWith(prefix)) {
            console.log(JSON.stringify({ id: original.id, skipped: "mailbox_identity_changed" }));
            continue;
          }
          const uid = Number(original.id.slice(prefix.length));
          if (!Number.isSafeInteger(uid) || uid < 1) throw new Error("缓存 UID 无效");
          const item = await client.fetchOne(uid, { source: { maxLength: 256 * 1024 }, size: true }, { uid: true });
          if (!item || !item.source) {
            console.log(JSON.stringify({ id: original.id, skipped: "message_not_available" }));
            continue;
          }
          const parsed = await parseMail(item.source, original.id, account, original.receivedAt, original.sourceUrl);
          if (parsed.messageId !== original.messageId) throw new Error("原始邮件身份不匹配，停止修复");
          const truncated = parsed.truncated || (item.size || 0) > item.source.length;
          if (parsed.body) {
            recoverable++;
            if (apply) {
              repaired += Number(store.db.prepare(
                "UPDATE mails SET data=json_set(data,'$.body',?,'$.truncated',json(?)) WHERE id=? AND length(trim(json_extract(data,'$.body')))=0",
              ).run(parsed.body, JSON.stringify(truncated), original.id).changes);
            }
          }
          console.log(JSON.stringify({ id: original.id, bodyLength: parsed.body.length, truncated, applied: apply && !!parsed.body }));
        }
      } finally { lock.release(); }
    } finally { await client.logout().catch(() => client.close()); }
  }
  console.log(JSON.stringify({ apply, recoverable, repaired }));
} finally {
  clearInterval(heartbeat);
  store.release();
  store.close();
}
