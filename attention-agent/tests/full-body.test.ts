import test from "node:test";
import assert from "node:assert/strict";
import { bodyPage, decodeBodyStructure } from "../src/mail-body.js";

test("full text crosses old raw/body limits, excludes attachments and preserves the last page", async () => {
  const text = "正文段落\n".repeat(24000) + "末尾真实要求";
  const html = `<p>${text}</p>`;
  const loaded: string[] = [];
  const result = await decodeBodyStructure({ type: "multipart/mixed", childNodes: [
    { type: "multipart/alternative", childNodes: [
      { part: "1.1", type: "text/plain" }, { part: "1.2", type: "text/html" },
    ] },
    { part: "2", type: "text/plain", disposition: "attachment" },
    { type: "message/rfc822", childNodes: [{ part: "3.1", type: "text/plain" }] },
  ] }, async part => {
    loaded.push(part.part!);
    return Buffer.from(part.part === "1.1" ? "  " : html);
  });
  assert.ok(Buffer.byteLength(html) > 256 * 1024);
  assert.deepEqual(loaded, ["1.1", "1.2"]);
  let offset = 0, combined = "", hash = "";
  for (;;) {
    const page = bodyPage(result.text, offset, 16000);
    combined += page.body;
    if (hash) assert.equal(page.sha256, hash);
    hash = page.sha256;
    assert.equal(page.sourceTruncated, false);
    assert.equal(page.bodyComplete, false);
    if (page.nextOffset === null) break;
    offset = page.nextOffset;
  }
  assert.equal(combined, result.text);
  assert.ok(combined.endsWith("末尾真实要求"));
});

test("plain alternative is preferred, while incomplete cached text never becomes complete", async () => {
  const result = await decodeBodyStructure({ type: "multipart/alternative", childNodes: [
    { part: "1", type: "text/plain" }, { part: "2", type: "text/html" },
  ] }, async part => Buffer.from(part.part === "1" ? "完整纯文本" : "<p>另一个版本</p>"));
  assert.equal(result.text, "完整纯文本");
  assert.equal(bodyPage(result.text, 0, 16000).bodyComplete, true);
  const cached = bodyPage("预览", 0, 16000, true);
  assert.equal(cached.sourceTruncated, true);
  assert.equal(cached.bodyComplete, false);
  assert.equal(cached.truncated, true);
});
