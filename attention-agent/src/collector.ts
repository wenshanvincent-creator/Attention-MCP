import type { Account } from "./domain.js";
import type { Store } from "./store.js";
import type { Secrets } from "./secrets.js";
import { readGmail, readImap } from "./mail.js";

// Callers own the shared database lease. Collection never invokes a model or Todoist.
export async function collectMail(
  store: Store,
  secrets: Secrets,
  redirect: string,
  accountIds?: Account["id"][],
) {
  const settings = store.settings();
  const accounts = settings.accounts.filter(
    (account) =>
      account.enabled && (!accountIds || accountIds.includes(account.id)),
  );
  if (!accounts.length && accountIds)
    throw new Error("请先在本机设置中启用要读取的邮箱");
  if (
    accountIds?.some((id) => !accounts.some((account) => account.id === id))
  ) {
    throw new Error("请求中包含未启用的邮箱，请先检查本机设置");
  }
  const result = { added: 0, errors: [] as string[] };
  for (const account of accounts) {
    try {
      result.added +=
        account.kind === "imap"
          ? await readImap(account, settings, secrets, store)
          : await readGmail(account, settings, secrets, store, redirect);
      store.set(`status:${account.id}`, {
        lastSuccess: new Date().toISOString(),
        error: null,
      });
    } catch {
      const previous = store.get<{ lastSuccess: string | null }>(
        `status:${account.id}`,
        { lastSuccess: null },
      );
      store.set(`status:${account.id}`, {
        ...previous,
        error: "读取失败，请检查账号授权、收信服务器和网络",
        lastAttempt: new Date().toISOString(),
      });
      result.errors.push(`${account.label}读取失败`);
    }
  }
  store.set("lastCollection", {
    ...result,
    finished: new Date().toISOString(),
  });
  return result;
}
