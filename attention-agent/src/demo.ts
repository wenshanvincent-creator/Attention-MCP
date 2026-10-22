import type { Analysis, Mail, Settings } from "./domain.js";
import { Store } from "./store.js";
import { applyAnalysis } from "./engine.js";

// Synthetic fixtures never enter the live store or call a model/Todoist.
export function demoSnapshot(settings: Settings) {
  const store = new Store(":memory:");
  const receivedAt = "2026-10-13T09:00:00-04:00";
  const samples: Mail[] = [
    {
      id: "demo-homework",
      accountId: "school",
      messageId: "demo-homework",
      subject: "经济学作业",
      sender: "课程老师（演示）",
      receivedAt,
      body: "请完成价格下限练习，2026年10月15日提交。",
      sourceUrl: "",
      attachments: [],
      truncated: false,
    },
    {
      id: "demo-news",
      accountId: "gmail",
      messageId: "demo-news",
      subject: "项目进展",
      sender: "项目伙伴（演示）",
      receivedAt,
      body: "新的阅读练习预览已经准备好了，周末有空可以看一下。",
      sourceUrl: "",
      attachments: [],
      truncated: false,
    },
    {
      id: "demo-unclear",
      accountId: "yeah",
      messageId: "demo-unclear",
      subject: "材料准备",
      sender: "活动组织者（演示）",
      receivedAt,
      body: "请把介绍材料整理好，按上次讨论的时间交。",
      sourceUrl: "",
      attachments: [],
      truncated: false,
    },
    {
      id: "demo-promotion",
      accountId: "gmail",
      messageId: "demo-promotion",
      subject: "本周促销",
      sender: "商店（演示）",
      receivedAt,
      body: "本周商品优惠活动。",
      sourceUrl: "",
      attachments: [],
      truncated: false,
    },
  ];
  samples.forEach((mail) => store.addMail(mail));
  const analysis: Analysis = {
    messages: [
      {
        messageId: samples[0].id,
        category: "action",
        summary: "完成价格下限练习，10月15日提交。",
        reason: "明确作业要求",
        tasks: [
          {
            title: "完成经济学价格下限练习",
            detail: "完成后提交给课程老师。",
            actionEvidence: "请完成价格下限练习",
            due: "2026-10-15",
            dueEvidence: "2026年10月15日提交",
            confidence: 0.99,
            existingTaskId: null,
          },
        ],
      },
      {
        messageId: samples[1].id,
        category: "info",
        summary: "阅读练习已有新预览，可以在空闲时查看。",
        reason: "与你的项目有关",
        tasks: [],
      },
      {
        messageId: samples[2].id,
        category: "review",
        summary: "需要准备介绍材料，但截止时间依赖之前的讨论。",
        reason: "缺少上下文",
        tasks: [
          {
            title: "整理活动介绍材料",
            detail: "先确认上次约定的提交时间。",
            actionEvidence: "请把介绍材料整理好",
            due: null,
            dueEvidence: null,
            confidence: 0.6,
            existingTaskId: null,
          },
        ],
      },
      {
        messageId: samples[3].id,
        category: "ignore",
        summary: "普通促销邮件",
        reason: "无需行动",
        tasks: [],
      },
    ],
  };
  applyAnalysis(store, samples, analysis, settings);
  const snapshot = {
    tasks: store.tasks(),
    messages: store.analyses(),
    ignored: 1,
  };
  store.close();
  return snapshot;
}
