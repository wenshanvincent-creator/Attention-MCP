import test from "node:test";
import assert from "node:assert/strict";
import { parseMail, parseGmail } from "../src/mail.js";
import { defaultSettings } from "../src/domain.js";

const parse = (source: string) => parseMail(
  Buffer.from(source.replace(/\n/g, "\r\n")), "test", defaultSettings.accounts[0],
  "2026-10-19T00:00:00Z", "https://example.test/",
);

test("HTML-only multipart/related inside multipart/mixed yields readable body", async () => {
  const mail = await parse(`MIME-Version: 1.0
Content-Type: multipart/mixed; boundary=outer

--outer
Content-Type: multipart/related; boundary=inner

--inner
Content-Type: text/html; charset=utf-8

<html><body><p>请周五提交作业 &amp; 报告</p><a href="https://example.test/task">作业链接</a></body></html>
--inner--
--outer--
`);
  assert.match(mail.body, /请周五提交作业 & 报告/);
  assert.match(mail.body, /https:\/\/example.test\/task/);
  assert.doesNotMatch(mail.body, /<html>|<p>/);
});

test("blank plain alternative uses HTML; text attachment is excluded", async () => {
  const mail = await parse(`MIME-Version: 1.0
Content-Type: multipart/mixed; boundary=outer

--outer
Content-Type: multipart/alternative; boundary=inner

--inner
Content-Type: text/plain; charset=utf-8

  
--inner
Content-Type: text/html; charset=utf-8

<p>真正正文</p>
--inner--
--outer
Content-Type: text/plain; charset=utf-8
Content-Disposition: attachment; filename="notes.txt"

附件文字不作为正文
--outer--
`);
  assert.equal(mail.body, "真正正文");
  assert.deepEqual(mail.attachments, ["notes.txt"]);
});

test("nonempty plain text remains preferred; empty message remains empty", async () => {
  const mail = await parse(`Content-Type: multipart/alternative; boundary=b

--b
Content-Type: text/plain; charset=utf-8

原有纯文本
--b
Content-Type: text/html; charset=utf-8

<p>另一个版本</p>
--b--
`);
  assert.equal(mail.body, "原有纯文本");
  assert.equal((await parse("Content-Type: text/plain\n\n")).body, "");
});

test("Gmail blank plain alternative does not mask HTML", async () => {
  const mail = await parseGmail({ parts: [
    { mimeType: "text/plain", body: { data: Buffer.from(" \n").toString("base64url") } },
    { mimeType: "text/html", body: { data: Buffer.from("<p>Gmail正文</p>").toString("base64url") } },
  ] }, "test", defaultSettings.accounts[2], "1792368000000", "remote");
  assert.equal(mail.body, "Gmail正文");
});
