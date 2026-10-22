import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { settingsSchema, validDue } from "./domain.js";
import { Store, projectRoot } from "./store.js";
import { createSecretStore } from "./secrets.js";
import { Engine, syncTasks } from "./engine.js";
import { gmailClient } from "./mail.js";
import { Todoist } from "./todoist.js";
import { demoSnapshot } from "./demo.js";
import { AttentionService } from "./attention-service.js";
import { createAttentionHttpHandler } from "./mcp.js";

const port = Number(process.env.ATTENTION_PORT || 4318);
const origin = `http://127.0.0.1:${port}`;
const redirect = `${origin}/oauth/callback`;
const token = randomBytes(32).toString("hex");
const store = new Store();
const secrets = createSecretStore();
await secrets.load();
const engine = new Engine(store, secrets, redirect);
const mcpService = new AttentionService(store, secrets, redirect);
const mcp = createAttentionHttpHandler(mcpService);
const oauthStates = new Map<string, number>();
let nextScan = Date.now() + store.settings().intervalMinutes * 60_000;

function json(response: ServerResponse, value: unknown, status = 200): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(value));
}
async function body(request: IncomingMessage): Promise<unknown> {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 50_000) throw new Error("提交的内容过长");
  }
  return JSON.parse(text || "{}");
}
function snapshot() {
  const settings = store.settings();
  return {
    hosted: process.platform !== "win32",
    settings,
    credentials: Object.fromEntries(
      [
        "schoolPassword",
        "yeahPassword",
        "gmailClientId",
        "gmailClientSecret",
        "gmailTokens",
        "gatewayKey",
        "todoistToken",
      ].map((key) => [key, !!secrets.get(key)]),
    ),
    running: engine.running,
    lastRun: store.get("lastRun", null),
    accounts: settings.accounts.map((account) => ({
      ...account,
      ...store.get(`status:${account.id}`, { lastSuccess: null, error: null }),
      backlog: store.get(`backlog:${account.id}`, false),
    })),
    tasks: store.tasks(),
    messages: store.analyses(),
    pending: Number(
      (
        store.db
          .prepare("SELECT COUNT(*) AS n FROM mails WHERE processed=0")
          .get() as { n: number }
      ).n,
    ),
    ignored: Number(
      (
        store.db
          .prepare(
            "SELECT COUNT(*) AS n FROM mails WHERE processed=1 AND json_extract(analysis,'$.category')='ignore'",
          )
          .get() as { n: number }
      ).n,
    ),
  };
}

async function route(request: IncomingMessage, response: ServerResponse) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  if (
    request.headers.host !== `127.0.0.1:${port}` ||
    (request.headers.origin && request.headers.origin !== origin)
  )
    return json(response, { error: "仅允许本机页面访问" }, 403);
  const url = new URL(request.url || "/", origin);
  if (url.pathname === "/mcp") return mcp.handle(request, response);
  if (
    url.pathname.startsWith("/api/") &&
    request.headers["x-attention-token"] !== token
  )
    return json(response, { error: "页面已失效，请刷新后重试" }, 403);
  if (request.method === "GET" && url.pathname === "/oauth/callback") {
    const state = url.searchParams.get("state") || "";
    const expiry = oauthStates.get(state);
    oauthStates.delete(state);
    if (!expiry || expiry < Date.now() || !url.searchParams.get("code"))
      throw new Error("Gmail 授权未完成，请返回设置重新连接");
    const client = gmailClient(secrets, redirect);
    const result = await client.getToken(url.searchParams.get("code")!);
    client.setCredentials(result.tokens);
    const profile = await client.request<{ emailAddress: string }>({
      url: "https://gmail.googleapis.com/gmail/v1/users/me/profile",
      timeout: 20_000,
    });
    await secrets.set("gmailTokens", JSON.stringify(result.tokens));
    const settings = store.settings();
    settings.accounts.find((account) => account.id === "gmail")!.email =
      profile.data.emailAddress;
    store.saveSettings(settings);
    response.writeHead(302, { Location: "/?gmail=connected" });
    return response.end();
  }
  if (
    request.method === "GET" &&
    ["/", "/app.js", "/style.css"].includes(url.pathname)
  ) {
    const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const content = (
      await readFile(resolve(projectRoot, "web", name), "utf8")
    ).replace("__ATTENTION_TOKEN__", token);
    response.writeHead(200, {
      "Content-Type": name.endsWith(".html")
        ? "text/html; charset=utf-8"
        : name.endsWith(".js")
          ? "text/javascript; charset=utf-8"
          : "text/css; charset=utf-8",
    });
    return response.end(content);
  }
  if (request.method === "GET" && url.pathname === "/api/state")
    return json(response, snapshot());
  if (request.method === "GET" && url.pathname === "/health")
    return json(response, { service: "Attention", pid: process.pid });
  if (request.method === "GET" && url.pathname === "/api/demo")
    return json(response, demoSnapshot(store.settings()));
  if (request.method === "POST" && url.pathname === "/api/stop") {
    if (engine.running || !store.acquire())
      throw new Error("请等待当前检查或 MCP 操作结束再停止助手");
    store.release();
    json(response, { stopped: true });
    setTimeout(stop, 200);
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/mcp/access") {
    if (!secrets.get("mcpToken"))
      await secrets.set("mcpToken", randomBytes(32).toString("hex"));
    return json(response, {
      url: `${origin}/mcp`,
      token: secrets.get("mcpToken"),
    });
  }
  if (request.method === "POST" && url.pathname === "/api/settings") {
    if (engine.running || !store.acquire())
      throw new Error("请等待当前检查或 MCP 操作结束再修改设置");
    try {
      const input = z
        .object({
          settings: settingsSchema,
          secrets: z.record(z.string(), z.string().max(10_000)),
        })
        .parse(await body(request));
      if (
        new Set(input.settings.accounts.map((account) => account.id)).size !== 3
      )
        throw new Error("邮箱设置存在重复项");
      for (const account of input.settings.accounts) {
        if (account.kind !== (account.id === "gmail" ? "gmail" : "imap"))
          throw new Error("邮箱类型不正确");
        if (account.enabled && !z.email().safeParse(account.email).success)
          throw new Error("启用的邮箱需要填写完整邮箱地址");
        if (account.kind === "imap" && !/^[a-z0-9.-]+$/i.test(account.host))
          throw new Error("收信服务器地址不正确");
      }
      const allowed = [
        "schoolPassword",
        "yeahPassword",
        "gmailClientId",
        "gmailClientSecret",
        "gatewayKey",
        "todoistToken",
      ];
      if (Object.keys(input.secrets).some((key) => !allowed.includes(key)))
        throw new Error("不支持的授权字段");
      for (const [key, value] of Object.entries(input.secrets))
        if (value.trim()) await secrets.set(key, value.trim());
      store.saveSettings(input.settings);
      nextScan = Date.now() + input.settings.intervalMinutes * 60_000;
      return json(response, { saved: true });
    } finally {
      store.release();
    }
  }
  if (request.method === "POST" && url.pathname === "/api/scan") {
    const result = await engine.scan();
    nextScan = Date.now() + store.settings().intervalMinutes * 60_000;
    return json(response, result);
  }
  if (request.method === "POST" && url.pathname === "/api/gmail/connect") {
    const client = gmailClient(secrets, redirect);
    const state = randomBytes(32).toString("hex");
    oauthStates.clear();
    oauthStates.set(state, Date.now() + 10 * 60_000);
    return json(response, {
      url: client.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: ["https://www.googleapis.com/auth/gmail.readonly"],
        state,
      }),
    });
  }
  if (request.method === "POST" && url.pathname === "/api/todoist/projects") {
    if (!secrets.get("todoistToken")) throw new Error("请先保存 Todoist 授权");
    return json(
      response,
      await new Todoist(secrets.get("todoistToken")).projects(),
    );
  }
  if (request.method === "POST" && url.pathname === "/api/task") {
    if (engine.running || !store.acquire())
      throw new Error("检查正在运行，请结束后再操作待办");
    const heartbeat = setInterval(() => store.renew(), 30_000);
    try {
      const input = z
        .object({
          id: z.string(),
          action: z.enum(["confirm", "dismiss", "complete"]),
          title: z.string().min(1).max(200).optional(),
          due: z.string().nullable().optional(),
        })
        .parse(await body(request));
      const task = store.task(input.id);
      if (!task) throw new Error("没有找到此待办");
      if (store.get(`outbox:${task.id}`, null))
        throw new Error("此任务的写入结果尚未确认，请先重新检查以重试同步");
      if (input.action === "confirm") {
        if (
          ["completed", "dismissed", "external-removed"].includes(task.status)
        )
          throw new Error("此待办已经结束");
        if (input.due !== undefined && !validDue(input.due))
          throw new Error("日期格式无效");
        if (input.title) task.title = input.title;
        if (input.due !== undefined) task.due = input.due;
        task.status = "ready";
        task.reviewReason = "";
        task.syncError = null;
        // Keep the original idempotency key when retrying an unacknowledged create.
      } else if (input.action === "complete") {
        if (task.todoistId)
          throw new Error("请在 Todoist 中完成此任务，下次检查会同步状态");
        task.status = "completed";
      } else {
        if (task.todoistId) throw new Error("已同步任务请在 Todoist 中处理");
        task.status = "dismissed";
      }
      task.updatedAt = new Date().toISOString();
      store.saveTask(task);
      if (store.settings().todoistEnabled && secrets.get("todoistToken"))
        await syncTasks(store, new Todoist(secrets.get("todoistToken")));
      return json(response, { saved: true });
    } finally {
      clearInterval(heartbeat);
      store.release();
    }
  }
  json(response, { error: "没有找到此页面" }, 404);
}

const server = createServer((request, response) => {
  route(request, response).catch((error) => {
    const message =
      error instanceof z.ZodError
        ? "设置不完整或格式不正确，请检查填写的内容"
        : error instanceof Error
          ? error.message
          : "操作未完成";
    // Provider errors may contain authorization/request data. Only local messages reach the browser.
    const safe =
      /^(请|已经|日期|此|没有|仅|页面|邮箱|收信|启用|不支持|提交|设置|检查|Gmail 授权)/.test(
        message,
      )
        ? message
        : "连接未完成，请检查授权和网络后重试";
    json(response, { error: safe }, 400);
  });
});
server.listen(port, "127.0.0.1", () =>
  console.log(
    `Attention 已启动：${origin}\n保持此进程运行才能定时检查；关闭电脑或休眠会暂停。`,
  ),
);
server.on("error", (error) => {
  console.error(
    (error as NodeJS.ErrnoException).code === "EADDRINUSE"
      ? "Attention 端口已被占用，请使用正在运行的窗口。"
      : "Attention 启动失败。",
  );
  process.exitCode = 1;
});
const timer = setInterval(() => {
  const settings = store.settings();
  if (!settings.autoRun || engine.running || Date.now() < nextScan) return;
  nextScan = Date.now() + settings.intervalMinutes * 60_000;
  engine.scan().catch(() =>
    store.set("lastRun", {
      started: new Date().toISOString(),
      errors: ["定时检查未完成，请检查设置"],
    }),
  );
}, 15_000);
function stop() {
  clearInterval(timer);
  void mcp.close();
  server.close();
  if (!engine.running) store.close();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
