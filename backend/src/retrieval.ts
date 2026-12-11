import { config } from "./config.js";
import type { DB } from "./db.js";
import type { LLMProvider } from "./llm/index.js";

export interface Passage {
  chunkId: number;
  documentId: string;
  title: string;
  version: number;
  pageStart: number | null;
  pageEnd: number | null;
  text: string;
  similarity: number;
}

const STOP = new Set(
  "a an and are as at be by can do does for from has have how i in is it its me my of on or our so that the their them there these this to was we what when where which who why will with you your".split(" "),
);

/** Turns a question into a safe FTS5 query: quoted terms joined with OR (so punctuation can't break the syntax). */
export function ftsQuery(q: string): string | null {
  const terms = (q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.\-/%$]*/gu) ?? [])
    .map((t) => t.replace(/[.\-/]+$/, ""))
    .filter((t) => t.length > 1 && !STOP.has(t));
  const uniq = [...new Set(terms)].slice(0, 24);
  return uniq.length ? uniq.map((t) => `"${t.replace(/"/g, "")}"`).join(" OR ") : null;
}

/**
 * Hybrid retrieval over ONE user's current document versions:
 * semantic (embedding cosine) + keyword (BM25), merged with reciprocal-rank fusion.
 * Keyword search matters for exact figures, codes and names in tables that embeddings blur.
 */
export async function retrieve(
  db: DB,
  llm: LLMProvider,
  userId: string,
  query: string,
  documentIds?: string[],
): Promise<Passage[]> {
  // The only path to passages. user_id and "current version of a ready document" are enforced here, in SQL.
  const scope = `c.user_id = ? AND d.user_id = ? AND d.status = 'ready' AND c.version = d.version${
    documentIds?.length ? ` AND d.id IN (${documentIds.map(() => "?").join(",")})` : ""
  }`;
  const scopeArgs = [userId, userId, ...(documentIds ?? [])];

  const rows = db
    .prepare(`SELECT c.id, c.embedding FROM chunks c JOIN documents d ON d.id = c.document_id WHERE ${scope}`)
    .all(...scopeArgs) as { id: number; embedding: Uint8Array }[];
  if (!rows.length) return [];

  const [qv] = await llm.embed([query], "query");
  const sims = new Map<number, number>();
  const scored = rows.map((r) => {
    const v = new Float32Array(r.embedding.buffer, r.embedding.byteOffset, r.embedding.byteLength / 4);
    let s = 0;
    for (let i = 0; i < v.length; i++) s += v[i] * qv[i];
    sims.set(r.id, s);
    return { id: r.id, s };
  });
  scored.sort((a, b) => b.s - a.s);
  const vectorRank = scored.slice(0, config.retrieval.candidates).map((r) => r.id);

  let keywordRank: number[] = [];
  const fq = ftsQuery(query);
  if (fq) {
    keywordRank = (
      db
        .prepare(
          `SELECT f.rowid AS id FROM chunks_fts f
           JOIN chunks c ON c.id = f.rowid JOIN documents d ON d.id = c.document_id
           WHERE chunks_fts MATCH ? AND ${scope}
           ORDER BY bm25(chunks_fts) LIMIT ?`,
        )
        .all(fq, ...scopeArgs, config.retrieval.candidates) as { id: number }[]
    ).map((r) => r.id);
  }

  const fused = new Map<number, number>();
  const add = (ids: number[]) => ids.forEach((id, rank) => fused.set(id, (fused.get(id) ?? 0) + 1 / (60 + rank)));
  add(vectorRank);
  add(keywordRank);
  const top = [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, config.retrieval.finalK).map(([id]) => id);
  if (!top.length) return [];

  const details = db
    .prepare(
      `SELECT c.id, c.document_id, d.title, c.version, c.page_start, c.page_end, c.text
       FROM chunks c JOIN documents d ON d.id = c.document_id
       WHERE c.id IN (${top.map(() => "?").join(",")}) AND ${scope}`,
    )
    .all(...top, ...scopeArgs) as any[];
  const byId = new Map(details.map((d) => [d.id, d]));
  return top
    .filter((id) => byId.has(id))
    .map((id) => {
      const d = byId.get(id);
      return {
        chunkId: id,
        documentId: d.document_id,
        title: d.title,
        version: d.version,
        pageStart: d.page_start,
        pageEnd: d.page_end,
        text: d.text,
        similarity: sims.get(id) ?? 0,
      };
    });
}
