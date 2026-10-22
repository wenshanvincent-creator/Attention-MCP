import type { MessageStructureObject } from "imapflow";
import { createHash } from "node:crypto";
import { extractAttachment, AttachmentError } from "./attachment-content.js";
import { inMailbox } from "./mail-attachments.js";
import type { Mail, Account } from "./domain.js";
import type { Secrets } from "./secrets.js";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
let reading = false;

function excluded(node: MessageStructureObject) {
  return node.disposition === "attachment" || !!node.dispositionParameters?.filename || !!node.parameters?.name;
}

// Resolve alternatives after decoding: an empty plain part must not mask HTML.
// Attachments and attached messages are never traversed as the email body.
export async function decodeBodyStructure(
  node: MessageStructureObject,
  load: (part: MessageStructureObject) => Promise<Buffer>,
): Promise<{ text: string; kind: "plain" | "html" }> {
  if (excluded(node)) return { text: "", kind: "plain" };
  if (node.type === "text/plain" || node.type === "text/html") {
    const decoded = await extractAttachment(await load(node), {
      filename: "body", contentType: node.type, charset: node.parameters?.charset,
    });
    return { text: (decoded.text || "").trim(), kind: node.type === "text/plain" ? "plain" : "html" };
  }
  if (!node.type.startsWith("multipart/")) return { text: "", kind: "plain" };
  if (node.type === "multipart/alternative") {
    const parts = node.childNodes || [];
    const ordered = [...parts.filter(part => part.type === "text/plain"),
      ...parts.filter(part => part.type !== "text/plain")];
    for (const part of ordered) {
      const decoded = await decodeBodyStructure(part, load);
      if (decoded.text) return decoded;
    }
    return { text: "", kind: "plain" };
  }
  const children = [];
  for (const child of node.childNodes || []) children.push(await decodeBodyStructure(child, load));
  return { text: children.filter(child => child.text).map(child => child.text).join("\n\n"),
    kind: children.some(child => child.text && child.kind === "html") ? "html" : "plain" };
}

export function bodyPage(text: string, offset: number, limit: number, sourceTruncated = false) {
  const end = Math.min(offset + limit, text.length);
  return {
    body: text.slice(offset, end), offset, totalCharacters: text.length,
    nextOffset: end < text.length ? end : null,
    sha256: createHash("sha256").update(text).digest("hex"),
    sourceTruncated, truncated: sourceTruncated || offset > 0 || end < text.length,
    bodyComplete: !sourceTruncated && offset === 0 && end === text.length,
  };
}

export async function readImapBody(mail: Mail, account: Account, secrets: Secrets) {
  if (reading) throw new AttachmentError("另一封邮件正文正在读取，请等它完成后再读。");
  reading = true;
  try {
    const text = await inMailbox(mail, account, secrets, async (client, uid, _attachments, structure) => {
      let size = 0;
      const decoded = await decodeBodyStructure(structure, async part => {
        const download = await client.download(String(uid), part.part || "1", {
          uid: true, maxBytes: MAX_BODY_BYTES + 1, chunkSize: 256 * 1024,
        });
        if (!download.content) throw new AttachmentError("邮箱没有返回正文内容，不能标记为完整。");
        const chunks: Buffer[] = [];
        for await (const chunk of download.content) {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            download.content.destroy();
            throw new AttachmentError("邮件文字部分超过2MiB读取上限，未将不完整正文标为完整。");
          }
          chunks.push(Buffer.from(chunk));
        }
        return Buffer.concat(chunks);
      });
      return decoded.text;
    });
    return text;
  } finally { reading = false; }
}
