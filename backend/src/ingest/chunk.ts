import type { Page } from "./extract.js";

export interface Chunk {
  text: string;
  pageStart: number | null;
  pageEnd: number | null;
}

const MAX = 1400; // characters per chunk (~350 tokens)
const OVERLAP = 250;

interface Block {
  text: string;
  page: number | null;
  table: boolean;
}

const isRow = (l: string) => l.includes(" | ");

/** Splits a page into paragraphs and table blocks (runs of " | " rows). */
function blocksOf(page: Page): Block[] {
  const blocks: Block[] = [];
  let cur: string[] = [];
  let curTable = false;
  const flush = () => {
    const text = cur.join("\n").trim();
    if (text) blocks.push({ text, page: page.page, table: curTable });
    cur = [];
  };
  for (const line of page.text.split("\n")) {
    if (!line.trim()) { flush(); curTable = false; continue; }
    const row = isRow(line);
    if (cur.length && row !== curTable) flush();
    curTable = row;
    cur.push(line);
  }
  flush();
  return blocks;
}

/** Breaks an oversized block into pieces <= MAX. Table pieces repeat the header row so each piece stays readable. */
function splitBlock(b: Block): Block[] {
  if (b.text.length <= MAX) return [b];
  if (b.table) {
    const [header, ...rows] = b.text.split("\n");
    const out: Block[] = [];
    let cur: string[] = [];
    let len = header.length;
    for (const r of rows) {
      if (cur.length && len + r.length + 1 > MAX) {
        out.push({ ...b, text: [header, ...cur].join("\n") });
        cur = [];
        len = header.length;
      }
      cur.push(r.length > MAX ? r.slice(0, MAX) : r);
      len += r.length + 1;
    }
    if (cur.length) out.push({ ...b, text: [header, ...cur].join("\n") });
    return out;
  }
  const sentences = b.text.split(/(?<=[.!?;:])\s+|\n/);
  const out: Block[] = [];
  let cur = "";
  for (let s of sentences) {
    while (s.length > MAX) {
      // A single huge "sentence" (e.g. no punctuation): hard cut on a space.
      const cut = s.lastIndexOf(" ", MAX) > MAX / 2 ? s.lastIndexOf(" ", MAX) : MAX;
      if (cur) { out.push({ ...b, text: cur }); cur = ""; }
      out.push({ ...b, text: s.slice(0, cut) });
      s = s.slice(cut).trim();
    }
    if (cur && cur.length + s.length + 1 > MAX) { out.push({ ...b, text: cur }); cur = ""; }
    cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) out.push({ ...b, text: cur });
  return out;
}

function tail(text: string): string {
  if (text.length <= OVERLAP) return text;
  const t = text.slice(-OVERLAP);
  const i = t.search(/[.!?\n]\s/);
  return (i >= 0 ? t.slice(i + 1) : t.slice(t.indexOf(" ") + 1)).trim();
}

export function chunkPages(pages: Page[]): Chunk[] {
  const blocks = pages.flatMap(blocksOf).flatMap(splitBlock);
  const chunks: Chunk[] = [];
  let parts: Block[] = [];
  let len = 0;
  const flush = () => {
    if (!parts.length) return;
    const pagesIn = parts.map((p) => p.page).filter((p): p is number => p !== null);
    chunks.push({
      text: parts.map((p) => p.text).join("\n\n"),
      pageStart: pagesIn.length ? Math.min(...pagesIn) : null,
      pageEnd: pagesIn.length ? Math.max(...pagesIn) : null,
    });
  };
  for (const b of blocks) {
    if (parts.length && len + b.text.length + 2 > MAX) {
      flush();
      const last = parts[parts.length - 1];
      // Overlap carries prose context forward; tables already repeat their header instead.
      const carry = !last.table && !b.table ? tail(last.text) : "";
      parts = carry && carry.length + b.text.length + 2 <= MAX ? [{ ...last, text: carry }] : [];
      len = parts.reduce((n, p) => n + p.text.length + 2, 0);
    }
    parts.push(b);
    len += b.text.length + 2;
  }
  flush();
  return chunks;
}
