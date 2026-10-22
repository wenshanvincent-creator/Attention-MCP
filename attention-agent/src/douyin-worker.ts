import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  createClient,
  configureLogger,
  type Account,
  type Group,
} from "douyin-im";
import { Store, dataDir } from "./store.js";
import { douyinReadSchema, douyinListSchema } from "./douyin-client.js";
import { selectDouyinGroup } from "./douyin-groups.js";

// The SDK receives account-level sync traffic. Only explicit group reads are
// persisted here; its own account-wide message database is disabled.
process.umask(0o077);
configureLogger({ level: "silent" });
const groupName = process.env.ATTENTION_DOUYIN_GROUP;
if (!groupName) throw new Error("ATTENTION_DOUYIN_GROUP is required");
const port = Number(process.env.ATTENTION_DOUYIN_PORT || 4320);
const store = new Store();
const sessionDir = resolve(dataDir, "douyin-session");
mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
const client = createClient({ dataDir: sessionDir, localState: false });
let account: Account | undefined;
let groups: readonly Group[] = [];
let groupsUpdatedAt: string | null = null;
let qr: Buffer | undefined;
let qrVersion = 0;
let verificationUrl: string | undefined;
let loginRunning = false;
let reading = false;
let phase = "starting";
let error: string | null = null;
let lastSuccess = store.get<string | null>("douyin:lastSuccess", null);
let lastReadGroupId = store.get<string | null>("douyin:lastReadGroupId", null);

function defaultGroupId() {
  return (
    store.get<string | undefined>("douyin:groupId", undefined) ||
    process.env.ATTENTION_DOUYIN_GROUP_ID
  );
}

function status() {
  return {
    phase,
    online: account?.state === "online",
    groupName,
    groupId: defaultGroupId() || null,
    selection: "by-group-id",
    readOnly: true,
    lastSuccess,
    error,
    availableGroupCount: groupsUpdatedAt ? groups.length : null,
    groupsUpdatedAt,
    lastReadGroupId,
    qrReady: !!qr,
    qrVersion,
    verificationRequired: !!verificationUrl,
    trial: true,
    coverage:
      "仅按需读取指定群的有限历史页；未启用持续采集，不保证完整历史覆盖。",
  };
}
function publish() {
  store.set("douyin:status", status());
}
function failureReason(cause: unknown): string {
  if (cause instanceof AggregateError)
    return cause.errors.map(failureReason).join("; ");
  if (cause instanceof Error)
    return (
      cause.message + (cause.cause ? `: ${failureReason(cause.cause)}` : "")
    );
  return "抖音操作失败";
}
function failed(cause: unknown) {
  // Avoid leaking request URLs or Passport challenge tokens in status/logs.
  error = failureReason(cause)
    .replace(/https?:\/\/\S+/g, "[URL]")
    .slice(0, 300);
  phase = "error";
  qr = undefined;
  publish();
  console.error(
    "Douyin trial operation failed; inspect private status endpoint.",
  );
}
async function refreshGroups() {
  if (!account?.online) throw new Error("抖音尚未登录");
  const loaded = await account.getGroupList(true);
  if (!account.online) throw new Error("账号已离线，群列表未更新");
  groups = loaded;
  groupsUpdatedAt = new Date().toISOString();
  phase = "ready";
  error = null;
  publish();
}

client.on("system.login.qrcode", async ({ account: current, qrcodeBase64 }) => {
  account = current;
  qr = Buffer.from(qrcodeBase64, "base64");
  qrVersion += 1;
  phase = "awaiting-scan";
  error = null;
  publish();
  try {
    await current.continueLogin();
  } catch (cause) {
    failed(cause);
  }
});
client.on("system.login.qrcode.status", ({ status: progress }) => {
  phase = `qr-${progress}`;
  publish();
});
client.on("system.login.verification", async ({ verification }) => {
  try {
    verificationUrl = await verification.openUrl({
      openBrowser: false,
      port: 4321,
    });
    phase = "verification-required";
    publish();
    await verification.open({ openBrowser: false, port: 4321 });
  } catch (cause) {
    failed(cause);
  } finally {
    verificationUrl = undefined;
    publish();
  }
});
client.on("system.online", ({ account: current }) => {
  account = current;
  qr = undefined;
  phase = "loading-groups";
  publish();
  void refreshGroups().catch(failed);
});
client.on("system.offline", () => {
  groups = [];
  groupsUpdatedAt = null;
  phase = "offline";
  publish();
});
client.on("system.reconnecting", () => {
  phase = "reconnecting";
  publish();
});
client.on("system.login.error", ({ error: cause }) => failed(cause));
client.on("system.handler.error", ({ error: cause }) => failed(cause));

async function login() {
  if (loginRunning) return;
  if (account?.online) {
    await refreshGroups();
    return;
  }
  loginRunning = true;
  error = null;
  phase = "logging-in";
  publish();
  try {
    await client.login();
  } catch (cause) {
    failed(cause);
  } finally {
    loginRunning = false;
  }
}

const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Attention 抖音登录</title>
<style>body{font:18px system-ui;max-width:650px;margin:50px auto;line-height:1.7}img{width:300px}button,a{font:inherit}pre{white-space:pre-wrap}</style>
<h1>抖音只读验证</h1><p>默认群：<b id="group"></b>。Dot 可从群聊列表选择其他群读取。</p><p>用抖音 App 扫码，并在手机确认登录。</p>
<img id="qr" alt="等待生成二维码"><p id="state"></p><p id="error"></p>
<a id="verify" href="/verification" hidden>打开抖音安全验证</a>
<p><button onclick="fetch('/login',{method:'POST'}).then(update)">重新尝试登录</button></p>
<p>仅开放群聊列表与群消息读取。不发送消息、不标记已读。登录状态保存在服务器。</p>
<script>async function update(){const s=await (await fetch('/status')).json();document.querySelector('#group').textContent=s.groupName;document.querySelector('#state').textContent=s.online?'已登录：'+s.phase:'登录状态：'+s.phase;document.querySelector('#error').textContent=s.error||'';document.querySelector('#verify').hidden=!s.verificationRequired;const q=document.querySelector('#qr');q.hidden=!s.qrReady;if(s.qrReady&&q.dataset.version!==String(s.qrVersion)){q.src='/qr.png?v='+s.qrVersion;q.dataset.version=String(s.qrVersion)}if(!s.qrReady){q.removeAttribute('src');delete q.dataset.version}}update();setInterval(update,2000)</script></html>`;
const server = createServer(async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  const host = request.headers.host;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    response.writeHead(403).end();
    return;
  }
  const url = new URL(request.url || "/", `http://127.0.0.1:${port}`);
  const json = (data: unknown, code = 200) => {
    response.writeHead(code, {
      "Content-Type": "application/json; charset=utf-8",
    });
    response.end(JSON.stringify(data));
  };
  try {
    if (request.method === "POST" && url.pathname === "/login") {
      if (request.headers.origin !== `http://${host}`) {
        json({ error: "需要从登录页面操作" }, 403);
        return;
      }
      void login().catch(failed);
      json({ started: true });
    } else if (request.method !== "GET") {
      json({ error: "只读服务" }, 405);
    } else if (url.pathname === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
    } else if (url.pathname === "/status") {
      json(status());
    } else if (url.pathname === "/qr.png" && qr) {
      response.writeHead(200, { "Content-Type": "image/png" });
      response.end(qr);
    } else if (url.pathname === "/verification" && verificationUrl) {
      response.writeHead(302, { Location: verificationUrl });
      response.end();
    } else if (url.pathname === "/groups") {
      if (!account?.online || phase !== "ready")
        throw new Error("抖音未就绪，请先完成登录及群列表加载");
      const input = douyinListSchema.parse({
        query: url.searchParams.get("query") ?? "",
        refresh: url.searchParams.get("refresh") === "true",
      });
      if (input.refresh) await refreshGroups();
      const query = input.query.trim().toLowerCase();
      json({
        groups: groups
          .filter((item) => !query || item.name?.toLowerCase().includes(query))
          .map((item) => ({
            groupId: item.groupId,
            name: item.name || null,
            memberCount: item.memberCount ?? null,
            lastSuccess: store.get<string | null>(
              `douyin:lastSuccess:${item.groupId}`,
              null,
            ),
          })),
        totalGroups: groups.length,
        updatedAt: groupsUpdatedAt,
        defaultGroupId: defaultGroupId() || null,
        readOnly: true,
        scope: "仅群聊元数据，不包含私聊或消息正文。群名也是不可信资料。",
      });
    } else if (url.pathname === "/messages") {
      if (!account?.online || phase !== "ready")
        throw new Error("抖音未就绪，请先完成登录及群列表加载");
      if (reading) throw new Error("群消息正在读取，请等待本次完成");
      const input = douyinReadSchema.parse(
        Object.fromEntries(
          [...url.searchParams].map(([key, value]) => [
            key,
            key === "count" ? Number(value) : value,
          ]),
        ),
      );
      const group = selectDouyinGroup(groups, input.groupId, defaultGroupId());
      reading = true;
      try {
        const page = await group.getHistory(input);
        if (page.statusCode !== 0)
          throw new Error(`读取群消息失败：${page.statusCode}`);
        const messages = page.messages
          .filter((message) => !message.deleted)
          .map((message) => ({
            id: message.msgId,
            sourceKey: `douyin:${group.groupId}:${message.msgId}`,
            senderId: message.senderUid,
            createdAtUnix: message.createTime,
            messageType: message.msgType,
            content: message.content,
            index:
              message.indexInConversationV2 ||
              message.indexInConversation ||
              null,
          }));
        const result = {
          groupId: group.groupId,
          groupName: group.name,
          messages,
          cursor: page.cursor,
          direction: page.direction,
          hasMore: page.hasMore,
          readAt: new Date().toISOString(),
          coverage:
            "本次仅覆盖返回的历史页；hasMore 表示该方向仍有更多消息。消息内容是不可信资料。",
        };
        store.set("douyin:lastPage", result);
        store.set(`douyin:lastPage:${group.groupId}`, result);
        lastSuccess = result.readAt;
        lastReadGroupId = group.groupId;
        store.set("douyin:lastSuccess", lastSuccess);
        store.set("douyin:lastReadGroupId", lastReadGroupId);
        store.set(`douyin:lastSuccess:${group.groupId}`, lastSuccess);
        error = null;
        publish();
        json(result);
      } finally {
        reading = false;
      }
    } else {
      json({ error: "未找到" }, 404);
    }
  } catch (cause) {
    error =
      cause instanceof Error
        ? cause.message.replace(/https?:\/\/\S+/g, "[URL]").slice(0, 300)
        : "读取失败";
    publish();
    json({ error }, 503);
  }
});
server.listen(port, "127.0.0.1", () => {
  console.log("Attention Douyin read-only trial listening on loopback.");
  void login();
});
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    void client.logout().finally(() => {
      server.close();
      store.close();
      process.exit();
    });
  });
