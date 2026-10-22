import type { ImapFlow, MessageStructureObject } from "imapflow";
import { createHash } from "node:crypto";
import { createImapClient } from "./mail.js";
import type { Mail, Account } from "./domain.js";
import type { Secrets } from "./secrets.js";

import { AttachmentError, type AttachmentContent } from "./attachment-content.js";
import { extractAttachmentBounded } from "./attachment-extraction.js";
export { AttachmentError, extractAttachment } from "./attachment-content.js";
const MAX_BYTES = 20 * 1024 * 1024;
// Keep the two most recent extracted documents so pagination does not download
// and parse the same large attachment again. Images are returned directly.
const textCache = new Map<string, { attachment: MailAttachment; bytes: number; sha256: string; content: AttachmentContent }>();

export interface MailAttachment {
  attachmentId: string;
  filename: string;
  contentType: string;
  encodedSize: number | null;
  disposition: string | null;
  charset?: string;
}

export function attachmentParts(root: MessageStructureObject): MailAttachment[] {
  const parts: MailAttachment[] = [];
  const visit = (node: MessageStructureObject) => {
    const filename = node.dispositionParameters?.filename || node.parameters?.name;
    if (!node.type.startsWith("multipart/") &&
        (filename || node.disposition === "attachment" ||
         !["text/plain", "text/html"].includes(node.type))) {
      parts.push({
        attachmentId: node.part || "1", filename: filename || "未命名附件",
        contentType: node.type, encodedSize: node.size ?? null,
        disposition: node.disposition || null, charset: node.parameters?.charset,
      });
      return;
    }
    node.childNodes?.forEach(visit);
  };
  visit(root);
  return parts;
}

export function attachmentUid(mail: Mail, account: Account, validity: string): number {
  const prefix = `${account.id}:${account.email}:${validity}:`;
  if (!mail.id.startsWith(prefix))
    throw new AttachmentError("邮箱账号或 UIDVALIDITY 已变化，不能用旧邮件标识读取附件；请重新收取邮件。");
  const suffix = mail.id.slice(prefix.length);
  if (!/^\d+$/.test(suffix) || !Number.isSafeInteger(Number(suffix)) || Number(suffix) < 1)
    throw new AttachmentError("邮件 UID 无效");
  return Number(suffix);
}

export async function inMailbox<T>(
  mail: Mail, account: Account, secrets: Secrets,
  work: (client: ImapFlow, uid: number, parts: MailAttachment[], structure: MessageStructureObject) => Promise<T>,
): Promise<T> {
  const client = createImapClient(account, secrets);
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      if (!client.mailbox) throw new AttachmentError("无法打开收件箱");
      const uid = attachmentUid(mail, account, String(client.mailbox.uidValidity));
      const item = await client.fetchOne(uid, { bodyStructure: true, envelope: true }, { uid: true });
      if (!item || !item.bodyStructure)
        throw new AttachmentError("原邮件已不在收件箱，无法读取原始内容；缓存不代表邮件仍可下载。");
      if (item.envelope?.messageId && item.envelope.messageId !== mail.messageId)
        throw new AttachmentError("原始邮件身份不匹配，已停止读取附件");
      return await work(client, uid, attachmentParts(item.bodyStructure), item.bodyStructure);
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => client.close()); }
}

export function listMailAttachments(mail: Mail, account: Account, secrets: Secrets) {
  return inMailbox(mail, account, secrets, async (_client, _uid, attachments) => ({
    messageId: mail.id, attachments, contentIsUntrusted: true,
    note: "这是邮箱实时 MIME 附件目录，不受正文下载的256KiB上限影响。使用 attachmentId 读取，不能把文件名当本地路径。",
  }));
}

let readingAttachment = false;

export async function readMailAttachment(
  mail: Mail, account: Account, secrets: Secrets, attachmentId: string, offset: number, limit: number,
) {
  const key = JSON.stringify([account.id, account.email, account.host, mail.id, mail.messageId, attachmentId]);
  const cached = textCache.get(key);
  if (cached) return Promise.resolve(attachmentPage(mail, cached.attachment, cached.bytes, cached.sha256, cached.content, offset, limit));
  if (readingAttachment) throw new AttachmentError("另一个附件正在读取，请等它完成后再读取；不要并发下载或解析附件。");
  readingAttachment = true;
  try {
    return await inMailbox(mail, account, secrets, async (client, uid, parts) => {
      const attachment = parts.find(part => part.attachmentId === attachmentId);
      if (!attachment) throw new AttachmentError("没有找到此附件标识，请先列出该邮件的真实附件目录。");
      const download = await client.download(String(uid), attachmentId, {
        uid: true, maxBytes: MAX_BYTES + 1, chunkSize: 4 * 1024 * 1024,
      });
      if (!download.content) throw new AttachmentError("邮箱没有返回附件内容");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of download.content) {
        size += chunk.length;
        if (size > MAX_BYTES) {
          download.content.destroy();
          throw new AttachmentError("附件超过20MiB读取上限，未返回不完整文件。");
        }
        chunks.push(Buffer.from(chunk));
      }
      const bytes = Buffer.concat(chunks);
      chunks.length = 0;
      let extracted: AttachmentContent;
      try { extracted = await extractAttachmentBounded(bytes, attachment); }
      catch (error) {
        if (error instanceof AttachmentError) throw error;
        throw new AttachmentError("附件解析失败，可能损坏、加密或格式与名称不符；未将失败当作空内容。");
      }
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (extracted.text !== undefined && extracted.text.length <= 1_100_000) {
        if (textCache.size >= 2) textCache.delete(textCache.keys().next().value!);
        textCache.set(key, { attachment, bytes: bytes.length, sha256, content: extracted });
      }
      return attachmentPage(mail, attachment, bytes.length, sha256, extracted, offset, limit);
    });
  } finally { readingAttachment = false; }
}

function attachmentPage(
  mail: Mail, attachment: MailAttachment, byteLength: number, sha256: string,
  extracted: AttachmentContent, offset: number, limit: number,
) {
    const { image, text, ...details } = extracted;
    const end = Math.min(offset + limit, text?.length || 0);
    return {
      metadata: {
        messageId: mail.id, attachment, byteLength, sha256,
        ...details, kind: image ? "image" : "text", contentIsUntrusted: true,
        ...(text !== undefined ? {
          text: text.slice(offset, end), offset, totalCharacters: text.length,
          nextOffset: end < text.length ? end : null,
          textAvailable: !!text.trim(),
        } : {}),
      },
      image,
    };
}
