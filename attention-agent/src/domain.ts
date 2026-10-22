import { z } from "zod";

export const accountSchema = z.object({
  id: z.enum(["school", "yeah", "gmail"]),
  label: z.string().min(1).max(40),
  kind: z.enum(["imap", "gmail"]),
  enabled: z.boolean(),
  email: z.string().max(200),
  host: z.string().max(200),
  port: z.number().int().min(1).max(65535),
});

export const settingsSchema = z.object({
  accounts: z.array(accountSchema).length(3),
  timezone: z.string().refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "请选择有效的时区"),
  intervalMinutes: z.number().int().min(5).max(1440),
  lookbackDays: z.number().int().min(1).max(90),
  maxPerScan: z.number().int().min(1).max(100),
  dailyMessageLimit: z.number().int().min(1).max(1000),
  autoRun: z.boolean(),
  cloudEnabled: z.boolean(),
  model: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[\w.-]+\/[\w.-]+$/),
  interests: z.string().max(2000),
  importantSenders: z.string().max(2000),
  todoistEnabled: z.boolean(),
  todoistProjectId: z.string().max(100),
});
export type Settings = z.infer<typeof settingsSchema>;
export type Account = z.infer<typeof accountSchema>;

export const defaultSettings: Settings = {
  accounts: [
    {
      id: "school",
      label: "学校邮箱",
      kind: "imap",
      enabled: false,
      email: "",
      host: "imap.qiye.163.com",
      port: 993,
    },
    {
      id: "yeah",
      label: "个人邮箱",
      kind: "imap",
      enabled: false,
      email: "",
      host: "imap.yeah.net",
      port: 993,
    },
    {
      id: "gmail",
      label: "Gmail",
      kind: "gmail",
      enabled: false,
      email: "",
      host: "",
      port: 993,
    },
  ],
  timezone: "America/New_York",
  intervalMinutes: 30,
  lookbackDays: 14,
  maxPerScan: 30,
  dailyMessageLimit: 200,
  autoRun: false,
  cloudEnabled: false,
  model: "openai/gpt-5.4-mini",
  interests:
    "学校作业、考试、课程安排；需要我回复、提交或参加的事情；我正在做的项目。",
  importantSenders: "",
  todoistEnabled: false,
  todoistProjectId: "",
};

export interface Mail {
  id: string;
  accountId: string;
  messageId: string;
  subject: string;
  sender: string;
  receivedAt: string;
  body: string;
  sourceUrl: string;
  attachments: string[];
  truncated: boolean;
}

export const proposedTaskSchema = z.object({
  title: z.string().min(1).max(200),
  detail: z.string().max(1500),
  actionEvidence: z.string().min(1).max(500),
  due: z.string().nullable(),
  dueEvidence: z.string().max(500).nullable(),
  confidence: z.number().min(0).max(1),
  existingTaskId: z.string().nullable(),
});
export const analysisSchema = z.object({
  messages: z.array(
    z.object({
      messageId: z.string(),
      category: z.enum(["action", "info", "ignore", "review"]),
      summary: z.string().max(1500),
      reason: z.string().max(500),
      tasks: z.array(proposedTaskSchema).max(10),
    }),
  ),
});
export type Analysis = z.infer<typeof analysisSchema>;
export type Proposal = z.infer<typeof proposedTaskSchema>;
export interface Task {
  id: string;
  title: string;
  detail: string;
  due: string | null;
  status:
    | "review"
    | "ready"
    | "synced"
    | "completed"
    | "dismissed"
    | "external-removed";
  reviewReason: string;
  evidence: string;
  mailIds: string[];
  todoistId: string | null;
  requestId: string;
  updatedAt: string;
  syncError: string | null;
}

export function validDue(value: string | null): boolean {
  if (value === null) return true;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(value);
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  }
  const datePart = value.slice(0, 10);
  return (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    ) &&
    validDue(datePart) &&
    Number.isFinite(Date.parse(value))
  );
}

export function reviewReasons(proposal: Proposal, mail: Mail): string[] {
  const reasons: string[] = [];
  if (proposal.confidence < 0.9) reasons.push("任务含义需要确认");
  if (!mail.body.includes(proposal.actionEvidence))
    reasons.push("未找到对应的行动原文");
  if (
    proposal.due &&
    (!validDue(proposal.due) ||
      !proposal.dueEvidence ||
      !mail.body.includes(proposal.dueEvidence))
  ) {
    reasons.push("截止时间缺少明确的原文依据");
  }
  if (
    !proposal.due &&
    /截止|提交时间|之前|due|deadline|by\s+(?:next|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i.test(
      mail.body,
    )
  ) {
    reasons.push("邮件提到时间要求，尚未确定具体日期");
  }
  if (mail.attachments.length) reasons.push("邮件含附件，需要确认附件中的要求");
  if (mail.truncated) reasons.push("邮件较长，正文未完整读取");
  return reasons;
}
