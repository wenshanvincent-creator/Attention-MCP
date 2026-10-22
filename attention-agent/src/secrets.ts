import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { dataDir } from "./store.js";
import { z } from "zod";

export interface Secrets {
  get(key: string): string;
  set(key: string, value: string): Promise<void>;
}

function protect(input: string, decrypt: boolean): Promise<string> {
  const operation = decrypt
    ? "$taskBytes=[Convert]::FromBase64String($taskInput); $taskResult=[Security.Cryptography.ProtectedData]::Unprotect($taskBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Text.Encoding]::UTF8.GetString($taskResult))"
    : "$taskBytes=[Text.Encoding]::UTF8.GetBytes($taskInput); $taskResult=[Security.Cryptography.ProtectedData]::Protect($taskBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($taskResult))";
  return new Promise((resolveResult, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Add-Type -AssemblyName System.Security; $taskInput=[Console]::In.ReadToEnd(); " +
          operation,
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
    );
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("本机凭据加密超时"));
    }, 15_000);
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error("无法使用 Windows 凭据加密"));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && output) resolveResult(output.trim());
      else reject(new Error("无法解密凭据，请使用保存凭据时的 Windows 账号"));
    });
    child.stdin.end(input);
  });
}

export class SecretStore implements Secrets {
  private values: Record<string, string> = {};
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly directory = dataDir) {}
  async load(): Promise<void> {
    if (process.platform !== "win32")
      throw new Error("此版本使用 Windows 凭据保护，需要 Windows");
    let encoded: string;
    try {
      encoded = await readFile(
        resolve(this.directory, "credentials.dpapi"),
        "utf8",
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    this.values = JSON.parse(await protect(encoded, true));
  }
  get(key: string): string {
    return this.values[key] || "";
  }
  set(key: string, value: string): Promise<void> {
    const next = this.queue
      .catch(() => {})
      .then(async () => {
        const values = { ...this.values, [key]: value };
        const encoded = await protect(JSON.stringify(values), false);
        await mkdir(this.directory, { recursive: true });
        const temporary = resolve(this.directory, "credentials.dpapi.tmp");
        await writeFile(temporary, encoded, { mode: 0o600 });
        await rename(temporary, resolve(this.directory, "credentials.dpapi"));
        this.values = values;
      });
    this.queue = next;
    return next;
  }
}

// Linux services receive decrypted credentials from systemd at runtime.
// They cannot replace those credentials through the local web panel.
export class ServiceSecretStore implements Secrets {
  private values: Record<string, string> = {};
  constructor(private readonly directory = process.env.CREDENTIALS_DIRECTORY) {}
  async load(): Promise<void> {
    if (!this.directory) throw new Error("服务器未配置 systemd 凭据目录");
    this.values = z
      .record(z.string(), z.string())
      .parse(
        JSON.parse(
          await readFile(
            resolve(this.directory, "attention-secrets.json"),
            "utf8",
          ),
        ),
      );
  }
  get(key: string): string {
    return this.values[key] || "";
  }
  async set(_key: string, _value: string): Promise<void> {
    throw new Error("服务器凭据需要通过部署更新，不能在面板中修改");
  }
}

export function createSecretStore() {
  return process.platform === "win32"
    ? new SecretStore()
    : new ServiceSecretStore();
}
