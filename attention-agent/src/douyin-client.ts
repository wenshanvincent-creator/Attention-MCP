import { z } from "zod";

export const douyinReadSchema = z.object({
  groupId: z
    .string()
    .regex(/^\d+$/)
    .optional()
    .describe("从群聊列表取得的群 ID；省略时读取原先配置的默认群。"),
  count: z.number().int().min(1).max(50).default(30),
  cursor: z.string().regex(/^\d+$/).optional(),
  direction: z.enum(["older", "newer"]).default("older"),
});

export const douyinListSchema = z.object({
  query: z.string().max(100).default(""),
  refresh: z
    .boolean()
    .default(false)
    .describe("新入群或群名变化时刷新；默认使用本次登录后取得的群列表。"),
});

export async function douyinRequest(
  path: "/status" | "/groups" | "/messages",
  input?: z.infer<typeof douyinReadSchema> | z.infer<typeof douyinListSchema>,
) {
  const base = process.env.ATTENTION_DOUYIN_URL;
  if (!base) throw new Error("请先启用服务器上的抖音只读验证服务");
  const url = new URL(path, base);
  if (input)
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  const data = (await response.json()) as Record<string, unknown>;
  if (!response.ok)
    throw new Error(`请求抖音失败：${data.error || response.status}`);
  return data;
}
