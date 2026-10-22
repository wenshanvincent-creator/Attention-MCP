import { randomUUID } from "node:crypto";
import {
  analysisSchema,
  reviewReasons,
  type Analysis,
  type Mail,
  type Settings,
  type Task,
} from "./domain.js";
import { Store } from "./store.js";
import type { Secrets } from "./secrets.js";
import { classify } from "./classifier.js";
import { collectMail } from "./collector.js";
import { Todoist } from "./todoist.js";

const normalize = (value: string) =>
  value.toLowerCase().replace(/[\s\p{P}]+/gu, "");
const now = () => new Date().toISOString();

export function applyAnalysis(
  store: Store,
  mails: Mail[],
  input: Analysis,
  settings: Settings,
): void {
  const analysis = analysisSchema.parse(input);
  const allowed = new Map(mails.map((mail) => [mail.id, mail]));
  if (
    analysis.messages.length !== allowed.size ||
    new Set(analysis.messages.map((item) => item.messageId)).size !==
      allowed.size ||
    analysis.messages.some((item) => !allowed.has(item.messageId))
  )
    throw new Error("整理结果与邮件不匹配");
  store.transaction(() => {
    for (const result of analysis.messages) {
      const mail = allowed.get(result.messageId)!;
      const duplicate = store.hasProcessedMessage(mail.messageId);
      if (duplicate && duplicate.id !== mail.id) {
        for (const task of store
          .tasks()
          .filter((task) => task.mailIds.includes(duplicate.id))) {
          if (!task.mailIds.includes(mail.id)) {
            task.mailIds.push(mail.id);
            store.saveTask(task);
          }
        }
        store.processed(mail.id, {
          category: "ignore",
          summary: "其他邮箱已经处理了同一封通知",
          reason: "邮件标识相同",
        });
        continue;
      }
      let category = result.category;
      let reason = result.reason;
      const important = settings.importantSenders
        .split(/[\s,，;；]+/)
        .filter(Boolean)
        .some((sender) =>
          mail.sender.toLowerCase().includes(sender.toLowerCase()),
        );
      if (
        category === "ignore" &&
        (important || mail.attachments.length || mail.truncated || !mail.body)
      ) {
        category = "review";
        reason = "重要来源、附件或未完整读取的内容需要确认";
      }
      if (category === "action" && !result.tasks.length) {
        category = "review";
        reason = "发现行动要求，但未提取出明确任务";
      }
      for (const proposal of result.tasks) {
        const reasons = reviewReasons(proposal, mail);
        if (result.category !== "action")
          reasons.push("此邮件需要你确认后才能加入待办");
        const known = store.tasks();
        const existing = proposal.existingTaskId
          ? known.find((task) => task.id === proposal.existingTaskId)
          : undefined;
        if (proposal.existingTaskId && !existing)
          reasons.push("没有找到对应的原待办");
        if (
          !existing &&
          known.some(
            (task) => normalize(task.title) === normalize(proposal.title),
          )
        )
          reasons.push("存在同名待办，需要确认是否同一件事");
        if (
          existing &&
          ["completed", "dismissed", "external-removed"].includes(
            existing.status,
          )
        )
          continue;
        if (existing?.due && !proposal.due)
          reasons.push("已有截止时间，新邮件没有给出明确更新");
        const task: Task = {
          id: existing?.id || randomUUID(),
          title: proposal.title,
          detail: proposal.detail,
          due:
            proposal.due &&
            !reasons.some((reason) => reason.includes("截止时间"))
              ? proposal.due
              : existing?.due || null,
          status: reasons.length ? "review" : "ready",
          reviewReason: reasons.join("；"),
          evidence: proposal.actionEvidence,
          mailIds: [...new Set([...(existing?.mailIds || []), mail.id])],
          todoistId: existing?.todoistId || null,
          requestId: randomUUID(),
          updatedAt: now(),
          syncError: null,
        };
        store.saveTask(task);
        if (reasons.length) category = "review";
      }
      store.processed(mail.id, { category, summary: result.summary, reason });
    }
  });
}

export async function syncTasks(
  store: Store,
  remote: Todoist,
): Promise<number> {
  const settings = store.settings();
  let written = 0;
  for (const task of store.tasks()) {
    const key = `outbox:${task.id}`;
    const saved = store.get<{ task: Task; projectId: string } | null>(
      key,
      null,
    );
    if (!["ready", "synced"].includes(task.status) && !saved) continue;
    try {
      if (task.todoistId) {
        const current = await remote.get(task.todoistId);
        if (!current || current.is_deleted) {
          task.status = "external-removed";
          store.transaction(() => {
            store.set(key, null);
            store.saveTask(task);
          });
          continue;
        }
        if (current.checked) {
          task.status = "completed";
          store.transaction(() => {
            store.set(key, null);
            store.saveTask(task);
          });
          continue;
        }
      }
      if (task.status === "ready" || saved) {
        const pending = saved || {
          task: structuredClone(task),
          projectId: settings.todoistProjectId,
        };
        // Freeze the request before sending: a lost response must retry the exact same create.
        store.set(key, pending);
        const created = await remote.write(
          pending.task,
          pending.task.mailIds
            .map((id) => store.mail(id))
            .filter((mail): mail is Mail => !!mail),
          { ...settings, todoistProjectId: pending.projectId },
        );
        const changed =
          task.title !== pending.task.title ||
          task.detail !== pending.task.detail ||
          task.due !== pending.task.due ||
          task.evidence !== pending.task.evidence;
        task.todoistId = created.id;
        task.status =
          task.status === "review" ? "review" : changed ? "ready" : "synced";
        task.syncError = null;
        if (changed) task.requestId = randomUUID();
        store.transaction(() => {
          store.set(key, null);
          store.saveTask(task);
        });
        written++;
      }
    } catch {
      task.syncError = "尚未同步成功，稍后会使用同一请求标识重试";
      store.saveTask(task);
    }
  }
  return written;
}

export interface ScanResult {
  started: string;
  finished?: string;
  added: number;
  analyzed: number;
  synced: number;
  errors: string[];
}
export class Engine {
  running = false;
  constructor(
    readonly store: Store,
    readonly secrets: Secrets,
    readonly redirect: string,
  ) {}
  async scan(): Promise<ScanResult> {
    if (this.running || !this.store.acquire())
      throw new Error("已经有一次检查正在运行");
    this.running = true;
    const heartbeat = setInterval(() => this.store.renew(), 30_000);
    const result: ScanResult = {
      started: now(),
      added: 0,
      analyzed: 0,
      synced: 0,
      errors: [],
    };
    try {
      const settings = this.store.settings();
      const collected = await collectMail(
        this.store,
        this.secrets,
        this.redirect,
      );
      result.added = collected.added;
      result.errors.push(...collected.errors);
      if (settings.cloudEnabled && this.secrets.get("gatewayKey")) {
        const date = new Intl.DateTimeFormat("en-CA", {
          timeZone: settings.timezone,
        }).format(new Date());
        const used = this.store.get(`usage:${date}`, 0);
        const budget = Math.max(
          0,
          Math.min(settings.maxPerScan, settings.dailyMessageLimit - used),
        );
        const pending = this.store.pending(budget);
        for (let offset = 0; offset < pending.length; offset += 5) {
          const batch = pending.slice(offset, offset + 5);
          // Count attempts before calling, so repeated provider failures also consume the local daily cap.
          this.store.set(
            `usage:${date}`,
            this.store.get(`usage:${date}`, 0) + batch.length,
          );
          try {
            applyAnalysis(
              this.store,
              batch,
              await classify(batch, this.store.tasks(), settings, this.secrets),
              settings,
            );
            result.analyzed += batch.length;
          } catch {
            result.errors.push(
              "云端整理失败，邮件已保留等待重试；请检查模型服务授权或额度",
            );
            break;
          }
        }
        if (!budget && this.store.pending(1).length)
          result.errors.push("今日整理数量已达设置的上限，明天继续");
      } else if (this.store.pending(1).length)
        result.errors.push("新邮件已收取，等待 Dot 整理；也可在设置中启用独立云端整理");
      if (settings.todoistEnabled && this.secrets.get("todoistToken"))
        result.synced = await syncTasks(
          this.store,
          new Todoist(this.secrets.get("todoistToken")),
        );
      result.finished = now();
      this.store.set("lastRun", result);
      return result;
    } finally {
      clearInterval(heartbeat);
      this.running = false;
      this.store.release();
    }
  }
}
