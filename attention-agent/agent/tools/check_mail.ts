import { defineTool } from "eve/tools";
import { z } from "zod";
import { Engine } from "../../src/engine.js";
import { Store } from "../../src/store.js";
import { SecretStore } from "../../src/secrets.js";
import { resolve } from "node:path";

export default defineTool({
  description:
    "根据本机已保存的授权和设置检查邮箱，整理新增消息，按设置同步 Todoist。返回检查状态，不返回凭据。",
  inputSchema: z.object({}),
  async execute() {
    const directory = resolve(
      process.env.ATTENTION_DATA_DIR || resolve(process.cwd(), ".attention"),
    );
    const store = new Store(resolve(directory, "attention.sqlite"));
    const secrets = new SecretStore(directory);
    try {
      await secrets.load();
      return await new Engine(
        store,
        secrets,
        "http://127.0.0.1:4318/oauth/callback",
      ).scan();
    } finally {
      store.close();
    }
  },
});
