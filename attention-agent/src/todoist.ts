import type { Task, Mail, Settings } from "./domain.js";

export class TodoistError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
interface RemoteTask {
  id: string;
  content: string;
  checked?: boolean;
  is_deleted?: boolean;
}
export class Todoist {
  constructor(
    private readonly token: string,
    private readonly request: typeof fetch = fetch,
  ) {}
  async call<T>(
    path: string,
    method = "GET",
    body?: unknown,
    requestId?: string,
  ): Promise<T> {
    const response = await this.request(
      `https://api.todoist.com/api/v1${path}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          ...(requestId ? { "X-Request-Id": requestId } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (!response.ok)
      throw new TodoistError(
        `Todoist 请求失败（${response.status}），请检查授权或稍后重试`,
        response.status,
      );
    return response.status === 204
      ? (undefined as T)
      : ((await response.json()) as T);
  }
  async projects(): Promise<{ id: string; name: string }[]> {
    const result = await this.call<{ results: { id: string; name: string }[] }>(
      "/projects",
    );
    return result.results;
  }
  async get(id: string): Promise<RemoteTask | null> {
    try {
      return await this.call(`/tasks/${encodeURIComponent(id)}`);
    } catch (error) {
      if (
        error instanceof TodoistError &&
        (error.status === 404 || error.status === 410)
      )
        return null;
      throw error;
    }
  }
  async write(
    task: Task,
    mails: Mail[],
    settings: Settings,
  ): Promise<RemoteTask> {
    const sources = mails
      .map((mail) => `来源：${mail.sender}｜${mail.subject}\n${mail.sourceUrl}`)
      .join("\n\n");
    const description =
      `${task.detail}\n\n原文依据：${task.evidence}\n\n${sources}`.slice(
        0,
        14000,
      );
    const body: Record<string, unknown> = { content: task.title, description };
    if (!task.todoistId && settings.todoistProjectId)
      body.project_id = settings.todoistProjectId;
    if (task.due)
      body[task.due.includes("T") ? "due_datetime" : "due_date"] = task.due;
    else if (task.todoistId) body.due_string = "no date";
    const path = task.todoistId
      ? `/tasks/${encodeURIComponent(task.todoistId)}`
      : "/tasks";
    return this.call(path, "POST", body, task.requestId);
  }
}
