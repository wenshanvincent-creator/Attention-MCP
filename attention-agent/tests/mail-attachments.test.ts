import test from "node:test";
import assert from "node:assert/strict";
import { attachmentParts, attachmentUid, extractAttachment } from "../src/mail-attachments.js";
import { defaultSettings, type Mail } from "../src/domain.js";
import { extractAttachmentBounded } from "../src/attachment-extraction.js";

test("real MIME part IDs distinguish duplicate names and include inline images", () => {
  assert.deepEqual(attachmentParts({ type: "multipart/mixed", childNodes: [
    { part: "1", type: "text/plain" },
    { part: "2", type: "application/pdf", parameters: { name: "要求.pdf" }, size: 100 },
    { part: "3", type: "application/pdf", dispositionParameters: { filename: "要求.pdf" } },
    { part: "4", type: "image/png", disposition: "inline" },
  ] }).map(item => [item.attachmentId, item.filename]), [
    ["2", "要求.pdf"], ["3", "要求.pdf"], ["4", "未命名附件"],
  ]);
});

test("cached IDs cannot cross accounts or mailbox UIDVALIDITY", () => {
  const account = { ...defaultSettings.accounts[0], email: "test@example.test" };
  const mail = { id: "school:test@example.test:123:42" } as Mail;
  assert.equal(attachmentUid(mail, account, "123"), 42);
  assert.throws(() => attachmentUid(mail, account, "124"), /UIDVALIDITY/);
  assert.throws(() => attachmentUid(mail, { ...account, email: "other@example.test" }, "123"), /账号/);
  assert.throws(() => attachmentUid({ ...mail, id: "school:test@example.test:123:42:2" }, account, "123"), /UID/);
});

test("text attachment decoding preserves Chinese and does not execute HTML", async () => {
  const text = await extractAttachment(Buffer.from("请提交报告"), { filename: "要求.txt", contentType: "text/plain" });
  assert.equal(text.text?.trim(), "请提交报告");
  const html = await extractAttachment(Buffer.from("<p>只读正文</p><script>execute()</script>"), { filename: "要求.html", contentType: "text/html" });
  assert.equal(html.text?.trim(), "只读正文");
  await assert.rejects(extractAttachment(Buffer.from("test"), { filename: "run.exe", contentType: "application/octet-stream" }), /暂不支持/);
});

test("images return actual bytes rather than a server-local filename", async () => {
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGZkAAAAASUVORK5CYII=", "base64");
  const result = await extractAttachment(bytes, { filename: "image.png", contentType: "image/png" });
  assert.deepEqual(Buffer.from(result.image!.data, "base64"), bytes);
  assert.equal(result.image!.mimeType, "image/png");
  assert.equal(result.text, undefined);
});

test("document parser runs in a child and a damaged document does not terminate the caller", async () => {
  const descriptor = { attachmentId: "2", filename: "bad.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", encodedSize: null, disposition: "attachment" };
  await assert.rejects(extractAttachmentBounded(Buffer.from("invalid ZIP"), descriptor), /附件解析失败/);
  const content = "BT /F1 12 Tf 20 100 Td (Worker PDF text) Tj ET";
  const pdf = Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n5 0 obj << /Length ${content.length} >> stream\n${content}\nendstream endobj\ntrailer << /Root 1 0 R >>\n%%EOF`);
  const result = await extractAttachmentBounded(pdf, { ...descriptor, filename: "small.pdf", contentType: "application/pdf" });
  assert.match(result.text!, /Worker PDF text/);
  assert.equal(result.pageCount, 1);
});
