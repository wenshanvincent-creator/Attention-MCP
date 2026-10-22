import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import {
  defaultSettings,
  settingsSchema,
  type Mail,
  type Settings,
  type Task,
} from "./domain.js";

export const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export const dataDir = resolve(
  process.env.ATTENTION_DATA_DIR || resolve(projectRoot, ".attention"),
);

export class Store {
  readonly db: DatabaseSync;
  private readonly leaseOwner = randomUUID();
  constructor(path = resolve(dataDir, "attention.sqlite")) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mails (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, data TEXT NOT NULL, processed INTEGER DEFAULT 0, analysis TEXT);
      CREATE INDEX IF NOT EXISTS mail_message_id ON mails(message_id);
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS lease (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, owner TEXT);`);
    if (
      !(
        this.db.prepare("PRAGMA table_info(lease)").all() as { name: string }[]
      ).some((column) => column.name === "owner")
    ) {
      this.db.exec("ALTER TABLE lease ADD COLUMN owner TEXT");
    }
  }
  get<T>(key: string, fallback: T): T {
    const row = this.db.prepare("SELECT value FROM kv WHERE key=?").get(key) as
      { value: string } | undefined;
    return row ? JSON.parse(row.value) : fallback;
  }
  set(key: string, value: unknown): void {
    this.db
      .prepare("INSERT OR REPLACE INTO kv VALUES (?,?)")
      .run(key, JSON.stringify(value));
  }
  settings(): Settings {
    return settingsSchema.parse(this.get("settings", defaultSettings));
  }
  saveSettings(settings: Settings): void {
    this.set("settings", settingsSchema.parse(settings));
  }
  transaction<T>(fn: () => T): T {
    // Composite services may call helpers that already own a transaction.
    if (this.db.isTransaction) return fn();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  addMail(mail: Mail): void {
    this.db
      .prepare("INSERT OR IGNORE INTO mails(id,message_id,data) VALUES (?,?,?)")
      .run(mail.id, mail.messageId, JSON.stringify(mail));
  }
  pending(limit: number): Mail[] {
    return (
      this.db
        .prepare(
          "SELECT data FROM mails WHERE processed=0 ORDER BY rowid LIMIT ?",
        )
        .all(limit) as { data: string }[]
    ).map((row) => JSON.parse(row.data));
  }
  mail(id: string): Mail | undefined {
    const row = this.db.prepare("SELECT data FROM mails WHERE id=?").get(id) as
      { data: string } | undefined;
    return row ? JSON.parse(row.data) : undefined;
  }
  processed(id: string, analysis: AnalysisRow): void {
    this.db
      .prepare("UPDATE mails SET processed=1,analysis=? WHERE id=?")
      .run(JSON.stringify(analysis), id);
  }
  analyses(): { mail: Mail; analysis: AnalysisRow }[] {
    return (
      this.db
        .prepare(
          "SELECT data,analysis FROM mails WHERE processed=1 ORDER BY rowid DESC LIMIT 200",
        )
        .all() as { data: string; analysis: string }[]
    ).map((row) => ({
      mail: JSON.parse(row.data),
      analysis: JSON.parse(row.analysis),
    }));
  }
  hasProcessedMessage(messageId: string): Mail | undefined {
    const row = this.db
      .prepare(
        "SELECT data FROM mails WHERE message_id=? AND processed=1 LIMIT 1",
      )
      .get(messageId) as { data: string } | undefined;
    return row ? JSON.parse(row.data) : undefined;
  }
  tasks(): Task[] {
    return (
      this.db.prepare("SELECT data FROM tasks ORDER BY rowid DESC").all() as {
        data: string;
      }[]
    ).map((row) => JSON.parse(row.data));
  }
  task(id: string): Task | undefined {
    return this.tasks().find((task) => task.id === id);
  }
  saveTask(task: Task): void {
    this.db
      .prepare("INSERT OR REPLACE INTO tasks VALUES (?,?)")
      .run(task.id, JSON.stringify(task));
  }
  acquire(): boolean {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM lease WHERE expires<?").run(Date.now());
      return (
        Number(
          this.db
            .prepare("INSERT OR IGNORE INTO lease VALUES (?,?,?)")
            .run("scan", Date.now() + 90_000, this.leaseOwner).changes,
        ) > 0
      );
    });
  }
  renew(): void {
    this.db
      .prepare("UPDATE lease SET expires=? WHERE id=? AND owner=?")
      .run(Date.now() + 90_000, "scan", this.leaseOwner);
  }
  release(): void {
    this.db
      .prepare("DELETE FROM lease WHERE id=? AND owner=?")
      .run("scan", this.leaseOwner);
  }
  close(): void {
    this.db.close();
  }
}
export interface AnalysisRow {
  category: "action" | "info" | "ignore" | "review";
  summary: string;
  reason: string;
}
