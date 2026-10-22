import { ImapFlow } from "imapflow";
import type { ConnectionOptions } from "node:tls";
import { simpleParser } from "mailparser";
import { OAuth2Client } from "google-auth-library";
import { createHash } from "node:crypto";
import type { Account, Mail, Settings } from "./domain.js";
import type { Secrets } from "./secrets.js";
import type { Store } from "./store.js";

export function gmailClient(secrets: Secrets, redirect: string): OAuth2Client {
  const id = secrets.get("gmailClientId");
  if (!id) throw new Error("请先填写 Google OAuth 客户端信息");
  const client = new OAuth2Client(
    id,
    secrets.get("gmailClientSecret"),
    redirect,
  );
  const saved = secrets.get("gmailTokens");
  if (saved) client.setCredentials(JSON.parse(saved));
  return client;
}

export async function parseMail(
  raw: Buffer,
  id: string,
  account: Account,
  receivedAt: string,
  sourceUrl: string,
): Promise<Mail> {
  const parsed = await simpleParser(raw, {
    skipHtmlToText: false,
    skipTextToHtml: true,
    skipImageLinks: true,
  });
  const body = await mailText(parsed);
  return {
    id,
    accountId: account.id,
    messageId:
      parsed.messageId || createHash("sha256").update(raw).digest("hex"),
    subject: parsed.subject || "无主题",
    sender: parsed.from?.text || "未知发件人",
    receivedAt,
    body: body.slice(0, 8000),
    sourceUrl,
    attachments: parsed.attachments.map(
      (item) => item.filename || "未命名附件",
    ),
    truncated: body.length > 8000,
  };
}

async function mailText(parsed: {
  text?: string;
  html?: string | false;
}): Promise<string> {
  const text = (parsed.text || "").trim();
  if (text || !parsed.html) return text;
  // Nested HTML-only MIME parts can leave mailparser.text unset. Parse the
  // decoded HTML as a root part so its HTML-to-text conversion also runs.
  const html = await simpleParser(
    Buffer.from(`Content-Type: text/html; charset=utf-8\r\n\r\n${parsed.html}`),
    { skipTextToHtml: true, skipImageLinks: true },
  );
  return (html.text || "").trim();
}

export function createImapClient(account: Account, secrets: Secrets): ImapFlow {
  const password = secrets.get(`${account.id}Password`);
  if (!account.email || !password)
    throw new Error("请填写邮箱地址和客户端授权码");
  const tls: ConnectionOptions & { family?: number } =
    process.env.ATTENTION_IMAP_FAMILY === "4" ? { family: 4 } : {};
  const client = new ImapFlow({
    host: account.host,
    port: account.port,
    secure: true,
    tls,
    auth: { user: account.email, pass: password },
    logger: false,
    clientInfo: { name: "Attention", version: "0.1" },
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 30_000,
  });
  client.on("error", () => {});
  return client;
}

export async function readImap(
  account: Account,
  settings: Settings,
  secrets: Secrets,
  store: Store,
): Promise<number> {
  const client = createImapClient(account, secrets);
  let added = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      if (!client.mailbox) throw new Error("无法打开收件箱");
      const validity = String(client.mailbox.uidValidity);
      const key = `imap:${account.id}:${account.email}:${account.host}`;
      const previous = store.get<{ validity: string; uid: number } | null>(
        key,
        null,
      );
      const query =
        previous?.validity === validity
          ? { uid: `${previous.uid + 1}:*` }
          : { since: new Date(Date.now() - settings.lookbackDays * 86400_000) };
      const found = await client.search(query, { uid: true });
      const uids = (found || [])
        .filter((uid) => previous?.validity !== validity || uid > previous.uid)
        .sort((a, b) => a - b)
        .slice(0, settings.maxPerScan);
      if (!uids.length) {
        store.set(`backlog:${account.id}`, false);
        return 0;
      }
      let fetched = 0;
      for await (const item of client.fetch(
        uids,
        {
          source: { maxLength: 256 * 1024 },
          uid: true,
          internalDate: true,
          envelope: true,
          size: true,
        },
        { uid: true },
      )) {
        const id = `${account.id}:${account.email}:${validity}:${item.uid}`;
        const sourceUrl =
          account.id === "school"
            ? "https://mail.qiye.163.com/"
            : "https://mail.yeah.net/";
        if (!item.source) throw new Error("服务器未返回邮件正文");
        const mail = await parseMail(
          item.source,
          id,
          account,
          item.internalDate instanceof Date
            ? item.internalDate.toISOString()
            : new Date().toISOString(),
          sourceUrl,
        );
        mail.truncated ||=
          (item.size || 0) > item.source.length ||
          !(item.internalDate instanceof Date);
        if (!store.mail(id)) {
          store.addMail(mail);
          added++;
        }
        fetched++;
      }
      if (fetched !== uids.length)
        throw new Error("部分邮件未返回，下一次会重试");
      store.set(key, { validity, uid: Math.max(...uids) });
      store.set(`backlog:${account.id}`, (found || []).length > uids.length);
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
  return added;
}

interface GmailList {
  messages?: { id: string }[];
  nextPageToken?: string;
}
export interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: GmailPart[];
}
export async function parseGmail(
  payload: GmailPart,
  id: string,
  account: Account,
  internalDate: string,
  remoteId: string,
): Promise<Mail> {
  const texts: GmailPart[] = [],
    attachments: string[] = [];
  const visit = (part: GmailPart) => {
    if (part.filename) {
      attachments.push(part.filename);
      return;
    }
    if (part.mimeType?.startsWith("text/") && part.body?.data) texts.push(part);
    for (const child of part.parts || []) visit(child);
  };
  visit(payload);
  const selected = texts.filter(
    (part) =>
      part.mimeType === "text/plain" &&
      Buffer.from(part.body!.data!, "base64url").toString("utf8").trim(),
  );
  const parts = selected.length
    ? selected
    : texts.filter((part) => part.mimeType === "text/html");
  const rawBody = parts
    .map((part) => Buffer.from(part.body!.data!, "base64url").toString("utf8"))
    .join("\n");
  const headers = payload.headers || [];
  const header = (name: string) =>
    headers.find((item) => item.name.toLowerCase() === name)?.value || "";
  const mime = selected.length ? "text/plain" : "text/html";
  const parsed = await simpleParser(
    Buffer.from(
      `Content-Type: ${mime}; charset=utf-8\r\n\r\n${rawBody.slice(0, 100_000)}`,
    ),
    { skipTextToHtml: true, skipImageLinks: true },
  );
  const text = await mailText(parsed);
  return {
    id,
    accountId: account.id,
    messageId: header("message-id") || id,
    subject: header("subject") || "无主题",
    sender: header("from") || "未知发件人",
    receivedAt: new Date(Number(internalDate)).toISOString(),
    body: text.slice(0, 8000),
    attachments,
    sourceUrl: `https://mail.google.com/mail/u/0/#all/${remoteId}`,
    truncated: text.length > 8000 || rawBody.length > 100_000,
  };
}
export async function readGmail(
  account: Account,
  settings: Settings,
  secrets: Secrets,
  store: Store,
  redirect: string,
): Promise<number> {
  if (!secrets.get("gmailTokens")) throw new Error("请先连接 Gmail");
  const client = gmailClient(secrets, redirect);
  const profile = await client.request<{ emailAddress: string }>({
    url: "https://gmail.googleapis.com/gmail/v1/users/me/profile",
    timeout: 20_000,
  });
  if (
    account.email &&
    profile.data.emailAddress.toLowerCase() !== account.email.toLowerCase()
  )
    throw new Error("授权的 Gmail 与设置的地址不同，请重新连接");
  const key = `gmail:${profile.data.emailAddress}`;
  const saved = store.get<{
    after: number;
    query?: string;
    pageToken?: string;
    started?: number;
  }>(key, {
    after: Math.floor(Date.now() / 1000) - settings.lookbackDays * 86400,
  });
  const query =
    saved.query ||
    `after:${saved.after} -in:spam -in:trash -in:sent -in:drafts`;
  const scanStarted = saved.started || Math.floor(Date.now() / 1000);
  let pageToken = saved.pageToken;
  let added = 0;
  // At most five pages per check. A saved page token drains larger backlogs without losing a page.
  for (let page = 0; page < 5; page++) {
    const result = await client.request<GmailList>({
      url: "https://gmail.googleapis.com/gmail/v1/users/me/messages",
      params: {
        q: query,
        maxResults: settings.maxPerScan,
        ...(pageToken ? { pageToken } : {}),
      },
      timeout: 20_000,
    });
    for (const item of result.data.messages || []) {
      const id = `gmail:${profile.data.emailAddress}:${item.id}`;
      if (store.mail(id)) continue;
      const result = await client.request<{
        payload: GmailPart;
        internalDate: string;
      }>({
        url: `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(item.id)}`,
        params: { format: "full" },
        timeout: 20_000,
      });
      store.addMail(
        await parseGmail(
          result.data.payload,
          id,
          account,
          result.data.internalDate,
          item.id,
        ),
      );
      added++;
    }
    pageToken = result.data.nextPageToken;
    if (!pageToken) {
      // One-day overlap covers delivery delays; database IDs suppress duplicates.
      store.set(key, { after: scanStarted - 86400 });
      store.set("backlog:gmail", false);
      break;
    }
    store.set(key, {
      after: saved.after,
      query,
      pageToken,
      started: scanStarted,
    });
    store.set("backlog:gmail", true);
    if (added >= settings.maxPerScan) break;
  }
  return added;
}
