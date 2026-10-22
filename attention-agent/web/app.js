const token = document.querySelector('meta[name="attention-token"]').content;
const content = document.querySelector("#content");
let stopped = false;
let state,
  demo = null,
  page = "inbox";
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
const date = (value) =>
  value
    ? new Intl.DateTimeFormat("zh-CN", {
        timeZone: state.settings.timezone,
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(value))
    : "尚未检查";
const safeLink = (value) =>
  /^https:\/\//.test(value || "") ? escape(value) : "";

async function api(path, data) {
  const response = await fetch(path, {
    method: data === undefined ? "GET" : "POST",
    headers: { "x-attention-token": token, "Content-Type": "application/json" },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "操作未完成");
  return result;
}
function notice(text) {
  const box = document.querySelector("#notice");
  box.textContent = text;
  box.hidden = !text;
}
async function action(work) {
  try {
    await work();
  } catch (error) {
    notice(error.message);
  }
}
function sourceDetails(mail) {
  return `<details><summary>查看原文依据</summary><p>${escape(mail.sender)}<br>${escape(mail.subject)}</p><div class="source-text">${escape(mail.body)}</div>${safeLink(mail.sourceUrl) ? `<p><a href="${safeLink(mail.sourceUrl)}" target="_blank" rel="noopener noreferrer">打开来源邮箱</a></p>` : ""}</details>`;
}
function taskEntry(task, messages, review = false) {
  const source = messages.find((item) => task.mailIds.includes(item.mail.id));
  const status = {
    ready: "等待同步",
    synced: "已加入 Todoist",
    review: "需要确认",
    completed: "已完成",
    "external-removed": "已从 Todoist 移除",
    dismissed: "已略过",
  }[task.status];
  return `<article class="entry"><div class="entry-top"><h3>${escape(task.title)}</h3>${task.due ? `<span class="due">${escape(task.due.includes("T") ? date(task.due) : task.due)}</span>` : ""}</div>
    <p>${escape(review ? task.reviewReason : task.detail)}</p><div class="meta"><span>${escape(status)}</span>${task.todoistId ? `<a href="https://app.todoist.com/app/task/${encodeURIComponent(task.todoistId)}" target="_blank" rel="noopener noreferrer">在 Todoist 查看</a>` : ""}<span>${escape(source?.mail.sender || "")}</span></div>
    ${task.syncError ? `<p class="badge">${escape(task.syncError)}</p>` : ""}${source ? sourceDetails(source.mail) : ""}
    ${!demo && review ? `<div class="review-editor"><label class="field">任务名称<input data-title="${escape(task.id)}" value="${escape(task.title)}"></label><label class="field">截止日期<input type="date" data-due="${escape(task.id)}" value="${escape(task.due?.slice(0, 10) || "")}"></label></div><div class="review-actions"><button class="small-button" data-confirm="${escape(task.id)}">确认并加入待办</button>${!task.todoistId ? `<button class="small-button" data-dismiss="${escape(task.id)}">略过</button>` : ""}</div>` : ""}
    ${!demo && !review && !task.todoistId ? `<div class="review-actions"><button class="small-button" data-complete="${escape(task.id)}">标记完成</button></div>` : ""}</article>`;
}
function section(title, entries, empty) {
  return `<section class="reading-section"><div class="section-title"><h2>${title}</h2><span class="count">${entries.length} 项</span></div>${entries.length ? entries.join("") : `<div class="empty">${empty}</div>`}</section>`;
}
function renderInbox() {
  const data = demo || state;
  const enabled = state.settings.accounts.some((account) => account.enabled);
  const tasks = data.tasks.filter((task) =>
    ["ready", "synced"].includes(task.status),
  );
  const reviews = data.tasks.filter((task) => task.status === "review");
  const infos = data.messages.filter(
    (item) => item.analysis.category === "info",
  );
  const unresolved = data.messages.filter(
    (item) =>
      item.analysis.category === "review" &&
      !data.tasks.some((task) => task.mailIds.includes(item.mail.id)),
  );
  const accountLabels = {
    school: "学校邮箱",
    yeah: "个人邮箱",
    gmail: "Gmail",
  };
  const welcome =
    !demo && !enabled
      ? `<div class="welcome"><h2>先把邮箱接进来。</h2><p>学校邮箱、yeah.net 和 Gmail 汇总到这里。整理后只留下需要行动、值得知道和需要确认的内容。</p><button class="primary" id="setup-button">连接我的邮箱</button></div>`
      : "";
  content.innerHTML = `${welcome}${state.running && !demo ? '<p class="busy-note">正在检查和整理，新结果会自动显示。</p>' : ""}<div class="reading-layout"><div>
    ${section(
      "需要做的事",
      tasks.map((task) => taskEntry(task, data.messages)),
      demo
        ? "演示中暂无更多任务。"
        : "还没有明确待办。首次使用请先连接邮箱并检查。",
    )}
    ${section(
      "值得看的消息",
      infos.map(
        ({ mail, analysis }) =>
          `<article class="entry"><h3>${escape(mail.subject)}</h3><p>${escape(analysis.summary)}</p><div class="meta"><span>${escape(accountLabels[mail.accountId] || mail.accountId)}</span><span>${escape(mail.sender)}</span></div>${sourceDetails(mail)}</article>`,
      ),
      "暂无整理后的消息。",
    )}
    ${section("需要确认", [...reviews.map((task) => taskEntry(task, data.messages, true)), ...unresolved.map(({ mail, analysis }) => `<article class="entry"><h3>${escape(mail.subject)}</h3><p>${escape(analysis.summary)}</p><p class="badge">${escape(analysis.reason)}</p>${sourceDetails(mail)}</article>`)], "没有需要你确认的疑点。")}
    <p class="footnote">${demo ? "演示略过 1 封普通促销。" : `已略过 ${state.ignored} 封重复或无关邮件；${state.pending} 封等待整理。`} 摘要保留最近 200 封已处理邮件，待办持续保留。</p></div>
    <aside class="sources"><h2>消息来源</h2>${state.accounts.map((account) => `<div class="source"><strong>${escape(account.label)}</strong><p>${demo ? "虚构演示来源" : !account.enabled ? "尚未启用" : account.error ? "本次读取失败" : "最近成功检查：" + date(account.lastSuccess)}</p>${!demo && account.error ? `<p class="source-error">${escape(account.error)}</p>` : ""}${!demo && account.backlog ? "<p>还有邮件等待下次补读</p>" : ""}</div>`).join("")}
      <p class="footnote">学校和个人邮箱读取收件箱。Gmail 排除已发、草稿、垃圾邮件和回收站。首次检查最近 ${state.settings.lookbackDays} 天。<br><br>ManageBac、微信、抖音尚未接入。</p></aside></div>`;
  document
    .querySelector("#setup-button")
    ?.addEventListener("click", () => showPage("settings"));
  for (const [attribute, verb] of [
    ["confirm", "confirm"],
    ["dismiss", "dismiss"],
    ["complete", "complete"],
  ]) {
    document.querySelectorAll(`[data-${attribute}]`).forEach((button) =>
      button.addEventListener("click", () =>
        action(async () => {
          const id = button.dataset[attribute];
          button.disabled = true;
          const payload = { id, action: verb };
          if (verb === "confirm") {
            payload.title = document.querySelector(
              `[data-title="${CSS.escape(id)}"]`,
            ).value;
            const task = state.tasks.find((task) => task.id === id);
            const due = document.querySelector(
              `[data-due="${CSS.escape(id)}"]`,
            ).value;
            payload.due =
              due === task.due?.slice(0, 10) ? task.due : due || null;
          }
          try {
            await api("/api/task", payload);
            await refresh();
          } finally {
            button.disabled = false;
          }
        }),
      ),
    );
  }
}
function field(label, name, value, type = "text", hint = "") {
  return `<label class="field">${label}<input name="${name}" type="${type}" value="${escape(value)}" ${type === "password" ? 'autocomplete="new-password"' : ""}>${hint ? `<small>${hint}</small>` : ""}</label>`;
}
function secret(label, name) {
  if (state.hosted)
    return `<div class="field">${label}<small>${state.credentials[name] ? "已在服务器配置。" : "尚未配置。"} 凭据通过部署更新。</small></div>`;
  return field(
    label,
    name,
    "",
    "password",
    state.credentials[name] ? "已保存，留空保留原授权。" : "尚未填写。",
  );
}
function toggle(label, name, checked) {
  return `<label class="toggle"><input type="checkbox" name="${name}" ${checked ? "checked" : ""}>${label}</label>`;
}
function renderSettings() {
  const s = state.settings;
  content.innerHTML = `<form id="settings-form" class="settings"><p class="settings-intro">${state.hosted ? "凭据在服务器上加密保存，由服务启动时载入；此处可调整检查方式和确认任务，凭据变更通过部署更新。" : "凭据用当前 Windows 账号加密保存，页面只显示是否已保存。可以先连接一个邮箱，再逐步接入其他来源。"}</p>
    ${s.accounts
      .filter((a) => a.kind === "imap")
      .map(
        (a) =>
          `<section class="setting-group"><h2>${escape(a.id === "school" ? "学校邮箱" : "yeah.net 邮箱")}</h2>${toggle("启用这个邮箱", a.id + "Enabled", a.enabled)}<div class="field-grid">${field("邮箱地址", a.id + "Email", a.email, "email")}${secret("客户端授权码", a.id + "Password")}${field("收信服务器", a.id + "Host", a.host)}${field("加密端口", a.id + "Port", a.port, "number")}</div><p>授权码从邮箱的“客户端设置”或“POP3/SMTP/IMAP”中生成；学校邮箱以账号提供的服务器地址为准。</p></section>`,
      )
      .join("")}
    <section class="setting-group"><div class="settings-title"><h2>Gmail</h2><span class="badge">${state.credentials.gmailTokens ? "已保存授权" : "尚未连接"}</span></div><p>通过 Google 的只读授权读取邮件。</p>${toggle("启用 Gmail", "gmailEnabled", s.accounts[2].enabled)}<div class="field-grid">${field("Gmail 地址", "gmailEmail", s.accounts[2].email, "email")}${secret("Google 客户端 ID", "gmailClientId")}${secret("Google 客户端密钥", "gmailClientSecret")}</div><details><summary>第一次连接 Gmail 怎么准备？</summary><p>在 Google Cloud 创建个人项目，启用 Gmail API，配置 OAuth 权限请求，创建“桌面应用”类型的 OAuth 客户端。将下载文件中的 client_id 和 client_secret 填入这里。保存后点击连接，在浏览器中授权。测试模式的授权通常 7 天失效；长期运行需正确配置应用发布状态，失效时面板会提示重新连接。</p><p><a href="https://developers.google.com/workspace/gmail/api/quickstart/nodejs" target="_blank" rel="noopener noreferrer">Google 官方设置说明</a></p></details><p><button type="button" class="secondary" id="gmail-connect">保存并连接 Gmail</button></p></section>
    <section class="setting-group"><h2>给 Dot 的 MCP 连接</h2><p>Dot 负责分析时，这里只需要学校/个人邮箱授权和 Todoist Token。Gmail 可以继续用 Dot 自己的连接，下面的云端模型配置可以跳过。Dot 的云端连接需通过私有 MCP Tunnel；本机地址只供这台电脑上的客户端使用。</p><button type="button" class="secondary" id="mcp-access">查看本机 MCP 连接</button><div id="mcp-connection"></div><p><a href="https://developers.openai.com/api/docs/guides/secure-mcp-tunnels" target="_blank" rel="noopener noreferrer">私有连接说明</a></p></section>
    <section class="setting-group"><h2>Attention 独立整理（Dot 使用时可跳过）</h2><p>启用后，新增邮件正文、主题、发件人和相关待办会发送到所选模型服务。附件正文暂不解析。由 Dot 整理时请保持此项关闭。</p>${toggle("允许云端整理邮件", "cloudEnabled", s.cloudEnabled)}<div class="field-grid">${secret("AI Gateway 密钥", "gatewayKey")}${field("整理模型", "model", s.model)}</div><p><a href="https://vercel.com/ai-gateway" target="_blank" rel="noopener noreferrer">获取模型服务授权</a>。模型调用另计费用；每天的邮件数量上限可在下方设置。</p></section>
    <section class="setting-group"><h2>Todoist</h2>${toggle("自动把明确任务写入 Todoist", "todoistEnabled", s.todoistEnabled)}<div class="field-grid">${secret("Todoist API Token", "todoistToken")}${field("项目 ID（留空放进收件箱）", "todoistProjectId", s.todoistProjectId)}</div><p>Token 位于 Todoist 设置 → 集成 → 开发者。<button type="button" class="small-button" id="project-list">保存并查看项目 ID</button></p><div id="projects"></div></section>
    <section class="setting-group"><h2>检查方式</h2><div class="field-grid">${field("时区", "timezone", s.timezone, "text", "按你的实际日期要求设置，例如 Asia/Shanghai 或 America/New_York。")}${field("每隔几分钟检查", "intervalMinutes", s.intervalMinutes, "number")}${field("首次检查最近几天", "lookbackDays", s.lookbackDays, "number")}${field("每次最多整理几封", "maxPerScan", s.maxPerScan, "number")}${field("每天最多尝试整理几封", "dailyMessageLimit", s.dailyMessageLimit, "number")}<label class="field full">你关心的内容<textarea name="interests">${escape(s.interests)}</textarea></label><label class="field full">重要发件人或域名<textarea name="importantSenders">${escape(s.importantSenders)}</textarea><small>例如老师邮箱，或 @shphschool.com；每行一个。疑似无关邮件也会保留供确认。</small></label></div>${toggle("程序运行时定时检查", "autoRun", s.autoRun)}</section>
    <div class="save-row"><button class="primary" type="submit">保存设置</button><span>${state.hosted ? "服务运行在云端，电脑关机或休眠不影响检查。" : "电脑关闭或休眠时暂停；此版本在本机面板查看摘要。"}</span></div></form>`;
  document
    .querySelector("#settings-form")
    .addEventListener("submit", (event) => {
      event.preventDefault();
      action(async () => {
        await save();
        notice("设置已保存。可以返回消息与待办，点击“现在检查”。");
        renderSettings();
      });
    });
  document.querySelector("#gmail-connect").addEventListener("click", () =>
    action(async () => {
      await save();
      const result = await api("/api/gmail/connect", {});
      window.location.assign(result.url);
    }),
  );
  document.querySelector("#project-list").addEventListener("click", () =>
    action(async () => {
      await save();
      const projects = await api("/api/todoist/projects", {});
      document.querySelector("#projects").textContent = projects
        .map((p) => `${p.name}：${p.id}`)
        .join("； ");
    }),
  );
  document.querySelector("#mcp-access").hidden = !!state.hosted;
  document.querySelector("#mcp-access").addEventListener("click", () =>
    action(async () => {
      const connection = await api("/api/mcp/access", {});
      document.querySelector("#mcp-connection").innerHTML =
        `<div class="field-grid"><label class="field">本机 MCP 地址<input readonly value="${escape(connection.url)}"></label><label class="field">Bearer 连接密钥<input readonly type="password" id="mcp-key" value="${escape(connection.token)}" autocomplete="off"></label></div><p><button type="button" class="small-button" id="mcp-copy">复制连接密钥</button> 仅用于你授权的 MCP 客户端，不需要贴在聊天里。</p>`;
      document.querySelector("#mcp-copy").addEventListener("click", () =>
        action(async () => {
          await navigator.clipboard.writeText(connection.token);
          notice("连接密钥已复制，请直接粘贴到 MCP 客户端的认证设置。");
        }),
      );
    }),
  );
}
async function save() {
  const form = new FormData(document.querySelector("#settings-form"));
  const settings = structuredClone(state.settings);
  settings.accounts = settings.accounts.map((a) => ({
    ...a,
    enabled: form.has(a.id + "Enabled"),
    email: String(form.get(a.id + "Email") || "").trim(),
    ...(a.kind === "imap"
      ? {
          host: String(form.get(a.id + "Host") || "").trim(),
          port: Number(form.get(a.id + "Port")),
        }
      : {}),
  }));
  for (const key of ["cloudEnabled", "todoistEnabled", "autoRun"])
    settings[key] = form.has(key);
  for (const key of [
    "timezone",
    "model",
    "interests",
    "importantSenders",
    "todoistProjectId",
  ])
    settings[key] = String(form.get(key) || "");
  for (const key of [
    "intervalMinutes",
    "lookbackDays",
    "maxPerScan",
    "dailyMessageLimit",
  ])
    settings[key] = Number(form.get(key));
  const secrets = Object.fromEntries(
    [
      "schoolPassword",
      "yeahPassword",
      "gmailClientId",
      "gmailClientSecret",
      "gatewayKey",
      "todoistToken",
    ].map((key) => [key, String(form.get(key) || "")]),
  );
  await api("/api/settings", { settings, secrets });
  state = await api("/api/state");
}
function showPage(value) {
  page = value;
  notice("");
  document.querySelector("#page-title").textContent =
    page === "inbox" ? "消息与待办" : "连接与设置";
  document.querySelector("#page-context").textContent =
    page === "inbox"
      ? "你的注意力，有一个入口。"
      : "让消息进来，让不重要的事留在外面。";
  document
    .querySelector("#inbox-nav")
    .classList.toggle("selected", page === "inbox");
  document
    .querySelector("#settings-nav")
    .classList.toggle("selected", page === "settings");
  if (page === "settings") {
    demo = null;
    document.querySelector("#demo-note").hidden = true;
    renderSettings();
  } else renderInbox();
}
async function refresh() {
  if (stopped) return;
  state = await api("/api/state");
  if (state.hosted) {
    document.querySelector("#runtime-location").textContent =
      "运行在云端服务器上";
    document.querySelector("#runtime-note").textContent =
      "电脑关机或休眠不影响检查，消息由 Dot 整理。";
    document.querySelector("#stop-button").hidden = true;
  }
  document.querySelector("#scan-button").disabled = state.running;
  document.querySelector("#scan-button").textContent = state.running
    ? "正在检查…"
    : "现在检查";
  if (page === "inbox") renderInbox();
}
document.querySelector("#stop-button").addEventListener("click", () =>
  action(async () => {
    await api("/api/stop", {});
    stopped = true;
    document.querySelector("#scan-button").disabled = true;
    notice("助手已停止。下次双击启动 Attention 即可继续。");
  }),
);
document
  .querySelector("#inbox-nav")
  .addEventListener("click", () => showPage("inbox"));
document
  .querySelector("#settings-nav")
  .addEventListener("click", () => showPage("settings"));
document.querySelector("#demo-button").addEventListener("click", () =>
  action(async () => {
    demo = await api("/api/demo");
    page = "inbox";
    showPage("inbox");
    document.querySelector("#demo-note").hidden = false;
  }),
);
document.querySelector("#leave-demo").addEventListener("click", () => {
  demo = null;
  document.querySelector("#demo-note").hidden = true;
  renderInbox();
});
document.querySelector("#scan-button").addEventListener("click", () =>
  action(async () => {
    demo = null;
    document.querySelector("#demo-note").hidden = true;
    const button = document.querySelector("#scan-button");
    button.disabled = true;
    button.textContent = "正在检查…";
    try {
      const result = await api("/api/scan", {});
      notice(
        result.errors.length
          ? result.errors.join("\n")
          : `检查完成：新增 ${result.added} 封，整理 ${result.analyzed} 封，写入 ${result.synced} 项待办。`,
      );
    } finally {
      await refresh();
    }
  }),
);
action(async () => {
  await refresh();
  if (new URLSearchParams(location.search).get("gmail") === "connected")
    notice("Gmail 授权已保存。在设置中启用这个邮箱后即可检查。");
});
setInterval(() => action(refresh), 10000);
