// Node 24 strips the content module's types directly. Avoid loading a TS
// transpiler in the resource-limited parser process, especially for PDF.js.
import { AttachmentError, extractAttachment } from "./attachment-content.ts";

process.once("message", async ({ bytes, attachment }) => {
  let response;
  try { response = { content: await extractAttachment(bytes, attachment) }; }
  catch (error) {
    response = { error: error instanceof AttachmentError ? error.message : "附件解析失败，可能损坏、加密或格式与名称不符；未将失败当作空内容。" };
  }
  process.send(response, () => process.disconnect());
});
