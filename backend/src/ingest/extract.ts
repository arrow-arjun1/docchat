import mammoth from "mammoth";

export interface Page {
  /** 1-based page number, or null when the format has no pages (DOCX, TXT). */
  page: number | null;
  text: string;
}

export interface Extracted {
  pages: Page[];
  pageCount: number | null;
}

export class ExtractionError extends Error {}

export const SUPPORTED = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
} as const;

export type Kind = keyof typeof SUPPORTED;

/** Decide the file type from its name AND its bytes; never trust the browser's MIME type. */
export function detectKind(filename: string, buf: Buffer): Kind {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") {
    if (buf.subarray(0, 1024).toString("latin1").includes("%PDF-")) return "pdf";
    throw new ExtractionError("This file has a .pdf name but is not a valid PDF.");
  }
  if (ext === "docx") {
    if (buf[0] === 0x50 && buf[1] === 0x4b) return "docx";
    throw new ExtractionError("This file has a .docx name but is not a valid Word document.");
  }
  if (ext === "txt" || ext === "md" || ext === "csv") {
    if (buf.subarray(0, 8000).includes(0)) throw new ExtractionError("This file looks binary, not text.");
    return ext;
  }
  throw new ExtractionError("Unsupported file type. Upload PDF, DOCX, TXT, MD or CSV.");
}

export async function extract(kind: Kind, buf: Buffer): Promise<Extracted> {
  switch (kind) {
    case "pdf":
      return extractPdf(buf);
    case "docx":
      return extractDocx(buf);
    case "csv":
      return { pages: [{ page: null, text: csvToRows(buf.toString("utf8")) }], pageCount: null };
    default:
      return { pages: [{ page: null, text: buf.toString("utf8").replace(/\r\n?/g, "\n") }], pageCount: null };
  }
}

// ---------- PDF ----------

interface Item {
  str: string;
  x: number;
  y: number;
  w: number;
  size: number;
}

/**
 * Rebuilds each page's lines from positioned text, so tables keep their rows:
 * cells on the same line that are separated by a wide gap are joined with " | ".
 * Plain text extraction would emit each cell on its own line and lose which value belongs to which row.
 */
export function layoutPage(items: Item[]): string {
  if (items.length === 0) return "";
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Item[][] = [];
  for (const it of items) {
    const line = lines[lines.length - 1];
    const tol = Math.max(2, it.size * 0.45);
    if (line && Math.abs(line[0].y - it.y) <= tol) line.push(it);
    else lines.push([it]);
  }
  const out: string[] = [];
  let prevY: number | null = null;
  let prevSize = 10;
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    let text = "";
    let end: number | null = null;
    for (const it of line) {
      if (end !== null) {
        const gap = it.x - end;
        if (gap > it.size * 1.6) text = text.trimEnd() + " | ";
        else if (gap > it.size * 0.12 && !text.endsWith(" ") && !it.str.startsWith(" ")) text += " ";
      }
      text += it.str;
      end = it.x + it.w;
    }
    text = text.replace(/[ \t]+/g, " ").trim();
    if (!text || /^\|?\s*$/.test(text)) continue;
    const y = line[0].y;
    const prevLine = out[out.length - 1] ?? "";
    const bothRows = prevLine.includes(" | ") && text.includes(" | ");
    if (prevY !== null && !bothRows && prevY - y > prevSize * 2) out.push(""); // paragraph gap (never inside a table)
    out.push(text);
    prevY = y;
    prevSize = line[0].size || prevSize;
  }
  return out.join("\n");
}

async function extractPdf(buf: Buffer): Promise<Extracted> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(buf),
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });
  let doc;
  try {
    doc = await task.promise;
  } catch (e: any) {
    if (e?.name === "PasswordException") throw new ExtractionError("This PDF is password-protected. Remove the password and upload it again.");
    throw new ExtractionError("This PDF could not be read. It may be damaged.");
  }
  const pages: Page[] = [];
  let chars = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: Item[] = [];
    for (const raw of content.items as any[]) {
      // pdfjs adds synthetic whitespace items that span column gaps; drop them so the real gap is measured.
      if (typeof raw.str !== "string" || raw.str.trim() === "") continue;
      const t = raw.transform as number[];
      items.push({ str: raw.str, x: t[4], y: t[5], w: raw.width ?? 0, size: Math.abs(t[3]) || raw.height || 10 });
    }
    const text = layoutPage(items);
    chars += text.replace(/\s/g, "").length;
    pages.push({ page: p, text });
    page.cleanup();
  }
  await task.destroy();
  if (chars < Math.max(50, doc.numPages * 20)) {
    throw new ExtractionError(
      "No readable text found. This looks like a scanned PDF (an image of text). Scanned PDFs are not supported yet: run OCR on it first, then upload again.",
    );
  }
  return { pages, pageCount: doc.numPages };
}

// ---------- DOCX ----------

const decode = (s: string) =>
  s.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

/** Converts mammoth's HTML to plain text, keeping tables as " | " rows. */
export function htmlToText(html: string): string {
  let s = html.replace(/<table[\s\S]*?<\/table>/g, (table) => {
    const rows = table.match(/<tr[\s\S]*?<\/tr>/g) ?? [];
    const lines = rows.map((r) =>
      (r.match(/<t[dh][\s\S]*?<\/t[dh]>/g) ?? [])
        .map((c) => decode(c.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim())
        .join(" | "),
    );
    return `\n\n${lines.join("\n")}\n\n`;
  });
  s = s
    .replace(/<\/(p|h[1-6]|li)>/g, "\n")
    .replace(/<br\s*\/?>/g, "\n")
    .replace(/<li>/g, "- ")
    .replace(/<[^>]+>/g, "");
  return decode(s).replace(/\n{3,}/g, "\n\n").trim();
}

async function extractDocx(buf: Buffer): Promise<Extracted> {
  try {
    const { value } = await mammoth.convertToHtml({ buffer: buf });
    return { pages: [{ page: null, text: htmlToText(value) }], pageCount: null };
  } catch {
    throw new ExtractionError("This Word document could not be read. It may be damaged or in the old .doc format.");
  }
}

// ---------- CSV ----------

export function csvToRows(csv: string): string {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (quoted) {
      if (c === '"' && csv[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell.trim()); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && csv[i + 1] === "\n") i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((c) => c)).map((r) => r.join(" | ")).join("\n");
}
