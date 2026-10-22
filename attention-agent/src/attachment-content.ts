import { fileURLToPath } from "node:url";
import { simpleParser } from "mailparser";
import type { MailAttachment } from "./mail-attachments.js";

export class AttachmentError extends Error {}

export interface AttachmentContent {
  text?: string;
  image?: { data: string; mimeType: string };
  pageCount?: number;
  extractedPages?: number;
  sourceTruncated?: boolean;
  note?: string;
}

export async function extractAttachment(
  bytes: Buffer, attachment: Pick<MailAttachment, "filename" | "contentType" | "charset">,
): Promise<AttachmentContent> {
  const type = attachment.contentType.toLowerCase();
  const extension = attachment.filename.toLowerCase().split(".").at(-1);
  if (["image/png", "image/jpeg", "image/gif", "image/webp"].includes(type)) {
    if (bytes.length > 5 * 1024 * 1024) throw new AttachmentError("图片超过5MiB，无法作为单次图像工具结果返回。");
    return { image: { data: bytes.toString("base64"), mimeType: type } };
  }
  if (type === "application/pdf" || extension === "pdf") {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // Resolve from package.json's directory, not a caller-controlled file path.
    const root = new URL("./", import.meta.resolve("pdfjs-dist/package.json"));
    const task = getDocument({
      data: new Uint8Array(bytes), useSystemFonts: false,
      cMapUrl: fileURLToPath(new URL("cmaps/", root)).replaceAll("\\", "/"), cMapPacked: true,
      standardFontDataUrl: fileURLToPath(new URL("standard_fonts/", root)).replaceAll("\\", "/"),
      verbosity: 0,
    });
    try {
      const doc = await task.promise;
      const pages: string[] = [];
      const count = Math.min(doc.numPages, 200);
      let total = 0;
      let extractedPages = 0;
      let hasText = false;
      for (let index = 1; index <= count; index++) {
        const page = await doc.getPage(index);
        const content = await page.getTextContent();
        const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("").trim();
        hasText ||= !!text;
        pages.push(`[第${index}页]\n${text}`);
        total += text.length;
        extractedPages = index;
        page.cleanup();
        if (total >= 1_000_000) break;
      }
      return {
        text: hasText ? pages.join("\n\n") : "", pageCount: doc.numPages, extractedPages,
        sourceTruncated: extractedPages < doc.numPages,
        note: hasText ? "提取PDF文字层；图表、排版和扫描图片不包含在文本中。" : "PDF未提取到文字层，可能是扫描件；未运行OCR，不能当作空白文件或已读完。",
      };
    } finally { await task.destroy(); }
  }
  if (type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || extension === "docx") {
    const { extractRawText } = await import("mammoth");
    const parsed = await extractRawText({ buffer: bytes });
    return { text: parsed.value, note: "提取Word段落与表格文字；不含图片文字和原版式。" };
  }
  if (type.startsWith("text/") || ["txt", "csv", "ics", "json", "md"].includes(extension || "")) {
    const parsed = await simpleParser(Buffer.concat([
      Buffer.from(`Content-Type: ${type === "text/html" ? "text/html" : "text/plain"}; charset=${attachment.charset || "utf-8"}\r\n\r\n`), bytes,
    ]), { skipTextToHtml: true, skipImageLinks: true });
    return { text: parsed.text || "" };
  }
  throw new AttachmentError("暂不支持此附件格式。当前支持文本PDF、DOCX、文本/CSV/ICS及PNG/JPEG/GIF/WebP图片；不执行附件或解压未知压缩包。");
}

