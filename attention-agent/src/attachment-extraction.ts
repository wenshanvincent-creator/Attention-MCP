import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { AttachmentError, extractAttachment, type AttachmentContent } from "./attachment-content.js";
import type { MailAttachment } from "./mail-attachments.js";

export async function extractAttachmentBounded(bytes: Buffer, attachment: MailAttachment): Promise<AttachmentContent> {
  const document = /^(application\/pdf|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document)$/.test(attachment.contentType)
    || /\.(pdf|docx)$/i.test(attachment.filename);
  if (!document) return extractAttachment(bytes, attachment);

  // A real attachment verification exhausted the shared host. Keep document
  // parsers out of the MCP process and cap their V8 heap and execution time.
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(new URL("./attachment-extract-worker.mjs", import.meta.url)), [], {
      execArgv: ["--max-old-space-size=128"],
      serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
    });
    let result: AttachmentContent | undefined;
    let failure: Error | undefined;
    const timeout = setTimeout(() => {
      failure = new AttachmentError("附件解析超过30秒，已停止解析；未将失败当作空正文。");
      child.kill("SIGKILL");
    }, 30_000);
    child.once("error", error => { failure = error; });
    child.once("message", (message: { content?: AttachmentContent; error?: string }) => {
      if (message.error) failure = new AttachmentError(message.error);
      else result = message.content;
    });
    child.once("close", () => {
      clearTimeout(timeout);
      if (result && !failure) resolve(result);
      else reject(failure || new AttachmentError("附件解析进程退出，可能超过内存上限；未返回不完整内容。"));
    });
    child.send({ bytes, attachment }, error => {
      if (error) { failure = error; child.kill("SIGKILL"); }
    });
  });
}
