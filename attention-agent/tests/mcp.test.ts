import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Store } from "../src/store.js";
import { AttentionService } from "../src/attention-service.js";

const cli = resolve("node_modules/tsx/dist/cli.mjs");
const data = (value: { structuredContent?: unknown }) =>
  value.structuredContent as Record<string, unknown>;
const proposal = {
  sourceKey: "gmail:test-thread:economics",
  title: "完成经济学练习",
  detail: "完成后提交",
  due: "2026-10-20",
  dueEvidence: "2026年10月20日提交",
  actionEvidence: "请完成经济学练习",
  confidence: 0.99,
  source: {
    subject: "作业通知",
    sender: "teacher@example.test",
    receivedAt: "2026-10-15T09:00:00-04:00",
    url: "https://mail.google.com/mail/u/0/#inbox/test-thread",
    body: "请完成经济学练习，2026年10月20日提交。",
  },
};

test("整理提交重放不重复创建任务，共享锁被占用时拒绝写入", async () => {
  const directory = await mkdtemp(join(tmpdir(), "attention-mcp-triage-"));
  const store = new Store(join(directory, "test.sqlite"));
  const concurrent = new Store(join(directory, "test.sqlite"));
  const service = new AttentionService(
    store,
    { get: () => "", set: async () => {} },
    "http://127.0.0.1:4318/oauth/callback",
  );
  try {
    store.addMail({
      id: "school-test",
      messageId: "school-test",
      accountId: "school",
      subject: proposal.source.subject,
      sender: proposal.source.sender,
      receivedAt: proposal.source.receivedAt,
      body: proposal.source.body,
      sourceUrl: "https://mail.qiye.163.com/",
      attachments: [],
      truncated: false,
    });
    const input = {
      messages: [
        {
          messageId: "school-test",
          category: "action" as const,
          summary: proposal.detail,
          reason: "明确作业要求",
          tasks: [
            {
              title: proposal.title,
              detail: proposal.detail,
              due: proposal.due,
              dueEvidence: proposal.dueEvidence,
              actionEvidence: proposal.actionEvidence,
              confidence: proposal.confidence,
              existingTaskId: null,
            },
          ],
        },
      ],
    };
    assert.equal(concurrent.acquire(), true);
    await assert.rejects(service.recordTriage(input), /正在检查或同步/);
    assert.equal(store.pending(1).length, 1);
    concurrent.release();
    assert.equal((await service.recordTriage(input)).recorded, 1);
    assert.equal((await service.recordTriage(input)).alreadyProcessed, 1);
    assert.equal(store.tasks().length, 1);
    assert.equal(store.pending(1).length, 0);
  } finally {
    concurrent.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("stdio 真正握手、任务重放去重、更新保留 ID，未授权同步明确失败", async () => {
  const directory = await mkdtemp(join(tmpdir(), "attention-mcp-stdio-"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, resolve("src/mcp-stdio.ts")],
    env: { ...process.env, ATTENTION_DATA_DIR: directory } as Record<
      string,
      string
    >,
    stderr: "ignore",
  });
  const client = new Client({ name: "protocol-test", version: "1" });
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    assert.ok(tools.some((tool) => tool.name === "attention_status"));
    assert.deepEqual(
      tools
        .filter((tool) => tool.name.includes("douyin"))
        .map((tool) => [tool.name, tool.annotations?.readOnlyHint]),
      [
        ["attention_douyin_status", true],
        ["attention_list_douyin_groups", true],
        ["attention_read_douyin_group", true],
      ],
    );
    const status = await client.callTool({
      name: "attention_status",
      arguments: {},
    });
    assert.equal(data(status).modelRequired, false);
    const first = await client.callTool({
      name: "attention_upsert_task",
      arguments: proposal,
    });
    assert.equal(first.isError, undefined);
    const task = data(first).task as { id: string; status: string };
    assert.equal(task.status, "ready");
    const replay = await client.callTool({
      name: "attention_upsert_task",
      arguments: proposal,
    });
    assert.equal(data(replay).changed, false);
    const changed = await client.callTool({
      name: "attention_upsert_task",
      arguments: {
        ...proposal,
        due: "2026-10-21",
        dueEvidence: "2026年10月21日提交",
        source: {
          ...proposal.source,
          body: "请完成经济学练习，改为2026年10月21日提交。",
        },
      },
    });
    assert.equal((data(changed).task as { id: string }).id, task.id);
    const uncertain = await client.callTool({
      name: "attention_upsert_task",
      arguments: {
        ...proposal,
        sourceKey: "gmail:another-task",
        title: "另一项任务",
        dueEvidence: "不存在的日期引文",
      },
    });
    assert.equal((data(uncertain).task as { status: string }).status, "review");
    const listed = await client.callTool({
      name: "attention_list_tasks",
      arguments: {},
    });
    assert.equal((data(listed).tasks as unknown[]).length, 2);
    const sync = await client.callTool({
      name: "attention_sync_todoist",
      arguments: {},
    });
    assert.equal(sync.isError, true);
    assert.match(JSON.stringify(sync.content), /Todoist/);
  } finally {
    await client.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("实际面板 HTTP MCP 路由校验密钥、来源，且可完成协议握手", async () => {
  const directory = await mkdtemp(join(tmpdir(), "attention-mcp-http-"));
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>((done) => reservation.close(() => done()));
  const child = spawn(process.execPath, [cli, resolve("src/server.ts")], {
    env: {
      ...process.env,
      ATTENTION_DATA_DIR: directory,
      ATTENTION_PORT: String(port),
    },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const client = new Client({ name: "http-protocol-test", version: "1" });
  try {
    await Promise.race([
      once(child.stdout!, "data"),
      new Promise((_, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("test server startup timeout")),
          15000,
        );
        timeout.unref();
      }),
    ]);
    const origin = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(`${origin}/mcp`)).status, 401);
    const page = await (await fetch(origin)).text();
    const csrf = /name="attention-token" content="([^"]+)"/.exec(page)![1];
    const accessResponse = await fetch(`${origin}/api/mcp/access`, {
      method: "POST",
      headers: { "x-attention-token": csrf },
    });
    assert.equal(accessResponse.status, 200);
    const access = (await accessResponse.json()) as {
      url: string;
      token: string;
    };
    const headers = { Authorization: `Bearer ${access.token}` };
    assert.equal(
      (
        await fetch(access.url, {
          headers: { ...headers, Origin: "https://example.test" },
        })
      ).status,
      403,
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(access.url), {
        requestInit: { headers },
      }),
    );
    assert.ok(
      (await client.listTools()).tools.some(
        (tool) => tool.name === "attention_read_douyin_group",
      ),
    );
    const status = await client.callTool({
      name: "attention_status",
      arguments: {},
    });
    assert.equal(status.isError, undefined);
    assert.equal(JSON.stringify(status).includes(access.token), false);
  } finally {
    await client.close();
    const closed = once(child, "exit");
    child.kill();
    await closed;
    await rm(directory, { recursive: true, force: true });
  }
});
