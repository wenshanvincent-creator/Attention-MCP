import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createAttentionMcp } from "./mcp.js";
import { AttentionService } from "./attention-service.js";
import { Store } from "./store.js";
import { createSecretStore } from "./secrets.js";

const store = new Store();
const secrets = createSecretStore();
await secrets.load();
const service = new AttentionService(
  store,
  secrets,
  `http://127.0.0.1:${process.env.ATTENTION_PORT || 4318}/oauth/callback`,
);
serveStdio(() => createAttentionMcp(service));
process.once("exit", () => store.close());
