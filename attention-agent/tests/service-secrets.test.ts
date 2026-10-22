import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ServiceSecretStore } from "../src/secrets.js";

test("服务器凭据读取 systemd 文件，拒绝面板修改和无效内容", async () => {
  const directory = await mkdtemp(join(tmpdir(), "attention-service-secrets-"));
  try {
    const path = join(directory, "attention-secrets.json");
    await writeFile(path, JSON.stringify({ todoistToken: "fake-token" }));
    const store = new ServiceSecretStore(directory);
    await store.load();
    assert.equal(store.get("todoistToken"), "fake-token");
    assert.equal(store.get("missing"), "");
    await assert.rejects(store.set("todoistToken", "replacement"), /部署更新/);
    await writeFile(path, JSON.stringify({ todoistToken: 42 }));
    await assert.rejects(new ServiceSecretStore(directory).load());
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
