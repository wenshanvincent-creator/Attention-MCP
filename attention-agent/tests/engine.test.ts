import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";
import {
  defaultSettings,
  validDue,
  type Analysis,
  type Mail,
} from "../src/domain.js";
import { applyAnalysis, syncTasks } from "../src/engine.js";
import { Todoist } from "../src/todoist.js";
import { parseGmail } from "../src/mail.js";
import { SecretStore } from "../src/secrets.js";

function mail(
  id = "mail-1",
  body = "请完成经济学练习，2026年10月15日提交。",
): Mail {
  return {
    id,
    accountId: "school",
    messageId: id,
    subject: "作业通知",
    sender: "老师 <teacher@example.test>",
    receivedAt: "2026-10-13T09:00:00-04:00",
    body,
    sourceUrl: "https://mail.qiye.163.com/",
    attachments: [],
    truncated: false,
  };
}
function analysis(
  message: Mail,
  due: string | null = "2026-10-15",
  existingTaskId: string | null = null,
): Analysis {
  return {
    messages: [
      {
        messageId: message.id,
        category: "action",
        summary: "请完成练习",
        reason: "明确要求",
        tasks: [
          {
            title: "完成经济学练习",
            detail: "完成后提交",
            actionEvidence: "请完成经济学练习",
            due,
            dueEvidence: due ? "2026年10月15日提交" : null,
            confidence: 0.99,
            existingTaskId,
          },
        ],
      },
    ],
  };
}

test("跨邮箱重复通知只创建一个任务，重启后仍保留处理进度", async () => {
  const directory = await mkdtemp(join(tmpdir(), "attention-dedup-"));
  const path = join(directory, "test.sqlite");
  let store = new Store(path);
  try {
    const first = mail();
    store.addMail(first);
    applyAnalysis(store, [first], analysis(first), defaultSettings);
    store.close();
    store = new Store(path);
    const copy = { ...first, id: "gmail-copy", accountId: "gmail" };
    store.addMail(copy);
    applyAnalysis(store, [copy], analysis(copy), defaultSettings);
    assert.equal(store.tasks().length, 1);
    assert.deepEqual(store.tasks()[0].mailIds, ["mail-1", "gmail-copy"]);
    assert.equal(store.pending(10).length, 0);
  } finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});
test("不完整的模型输出不会把邮件标记为已处理", () => {
  const store = new Store(":memory:");
  try {
    const first = mail();
    store.addMail(first);
    assert.throws(() =>
      applyAnalysis(store, [first], { messages: [] }, defaultSettings),
    );
    assert.equal(store.pending(5).length, 1);
  } finally {
    store.close();
  }
});
test("虚构日期和正文里不存在的日期依据留给用户确认", () => {
  const store = new Store(":memory:");
  try {
    const first = mail();
    store.addMail(first);
    const result = analysis(first, "2026-02-30");
    applyAnalysis(store, [first], result, defaultSettings);
    assert.equal(store.tasks()[0].status, "review");
    assert.equal(store.tasks()[0].due, null);
    assert.equal(validDue("2026-02-30T09:00:00-04:00"), false);
  } finally {
    store.close();
  }
});
test("截止时间变化更新原任务，已完成任务不会重新创建", () => {
  const store = new Store(":memory:");
  try {
    const first = mail();
    store.addMail(first);
    applyAnalysis(store, [first], analysis(first), defaultSettings);
    const id = store.tasks()[0].id;
    const update = mail(
      "mail-2",
      "请完成经济学练习，2026年10月15日提交。改为2026年10月16日提交。",
    );
    store.addMail(update);
    const result = analysis(update, "2026-10-16", id);
    result.messages[0].tasks[0].dueEvidence = "2026年10月16日提交";
    applyAnalysis(store, [update], result, defaultSettings);
    assert.equal(store.tasks().length, 1);
    assert.equal(store.tasks()[0].due, "2026-10-16");
    const completed = store.tasks()[0];
    completed.status = "completed";
    store.saveTask(completed);
    const third = mail("mail-3");
    store.addMail(third);
    applyAnalysis(
      store,
      [third],
      analysis(third, "2026-10-15", id),
      defaultSettings,
    );
    assert.equal(store.tasks().length, 1);
    assert.equal(store.tasks()[0].status, "completed");
  } finally {
    store.close();
  }
});
test("附件依赖和同名但无法确认关联的任务不会自动写入", () => {
  const store = new Store(":memory:");
  try {
    const first = mail();
    store.addMail(first);
    applyAnalysis(store, [first], analysis(first), defaultSettings);
    const second = { ...mail("mail-2"), attachments: ["要求.pdf"] };
    store.addMail(second);
    applyAnalysis(store, [second], analysis(second), defaultSettings);
    const task = store.tasks().find((task) => task.mailIds.includes("mail-2"))!;
    assert.equal(task.status, "review");
    assert.match(task.reviewReason, /附件/);
    assert.match(task.reviewReason, /同名/);
  } finally {
    store.close();
  }
});
test("Todoist 回应丢失后重试复用原请求，即使期间任务发生了变化", async () => {
  const store = new Store(":memory:");
  const calls: { id: string; body: unknown }[] = [];
  let attempts = 0;
  const mock: typeof fetch = async (_url, options) => {
    calls.push({
      id: (options!.headers as Record<string, string>)["X-Request-Id"],
      body: JSON.parse(options!.body as string),
    });
    if (attempts++ === 0) throw new Error("lost response");
    return new Response(JSON.stringify({ id: "remote-1", checked: false }), {
      status: 200,
    });
  };
  try {
    const first = mail();
    store.addMail(first);
    applyAnalysis(store, [first], analysis(first), defaultSettings);
    const remote = new Todoist("test-token", mock);
    await syncTasks(store, remote);
    assert.equal(store.tasks()[0].status, "ready");
    assert.ok(store.tasks()[0].syncError);
    const task = store.tasks()[0];
    task.detail = "更新后的要求";
    task.status = "review";
    task.requestId = "different-revision";
    store.saveTask(task);
    await syncTasks(store, remote);
    assert.equal(calls[0].id, calls[1].id);
    assert.deepEqual(calls[0].body, calls[1].body);
    assert.equal(store.tasks()[0].todoistId, "remote-1");
    assert.equal(store.tasks()[0].status, "review");
    assert.equal(store.get(`outbox:${task.id}`, null), null);
  } finally {
    store.close();
  }
});
test("Todoist 中已经完成的任务只更新本机状态，不重新写入", async () => {
  const store = new Store(":memory:");
  let writes = 0;
  const mock: typeof fetch = async (_url, options) => {
    if (options!.method !== "GET") writes++;
    return new Response(JSON.stringify({ id: "remote-1", checked: true }), {
      status: 200,
    });
  };
  try {
    const first = mail();
    store.addMail(first);
    applyAnalysis(store, [first], analysis(first), defaultSettings);
    const task = store.tasks()[0];
    task.todoistId = "remote-1";
    store.saveTask(task);
    await syncTasks(store, new Todoist("test-token", mock));
    assert.equal(writes, 0);
    assert.equal(store.tasks()[0].status, "completed");
  } finally {
    store.close();
  }
});
test("Gmail MIME 邮件保留正文和附件名称，不把附件当正文", async () => {
  const parsed = await parseGmail(
    {
      headers: [
        { name: "Subject", value: "材料" },
        { name: "Message-ID", value: "original-id" },
      ],
      parts: [
        {
          mimeType: "text/plain",
          body: { data: Buffer.from("请准备材料").toString("base64url") },
        },
        {
          mimeType: "application/pdf",
          filename: "要求.pdf",
          body: { attachmentId: "attachment-only", size: 500_000 },
        },
      ],
    },
    "gmail:test",
    defaultSettings.accounts[2],
    "1791896400000",
    "remote-id",
  );
  assert.equal(parsed.body, "请准备材料");
  assert.deepEqual(parsed.attachments, ["要求.pdf"]);
  assert.equal(parsed.messageId, "original-id");
});
test("Windows 加密凭据可以重新载入，密文不包含原文", async () => {
  const directory = await mkdtemp(join(tmpdir(), "attention-secrets-"));
  try {
    const secrets = new SecretStore(directory);
    await secrets.load();
    await secrets.set("fixture", "fake-fixture-value");
    const reloaded = new SecretStore(directory);
    await reloaded.load();
    assert.equal(reloaded.get("fixture"), "fake-fixture-value");
    const { readFile } = await import("node:fs/promises");
    assert.equal(
      (await readFile(join(directory, "credentials.dpapi"), "utf8")).includes(
        "fake-fixture-value",
      ),
      false,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
