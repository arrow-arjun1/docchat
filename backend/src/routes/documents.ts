import crypto from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { config } from "../config.js";
import type { DB } from "../db.js";
import { tx } from "../db.js";
import { detectKind, ExtractionError, SUPPORTED } from "../ingest/extract.js";
import type { Ingestor } from "../ingest/pipeline.js";

// Files are held in memory only while they are processed and are never written to disk.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });

const parseJson = (s: string | null) => (s ? JSON.parse(s) : []);

function present(d: any) {
  return {
    id: d.id,
    title: d.title,
    filename: d.filename,
    sizeBytes: d.size_bytes,
    version: d.version,
    status: d.status,
    error: d.error,
    pageCount: d.page_count,
    chunkCount: d.chunk_count,
    summary: d.summary,
    suggestedQuestions: parseJson(d.suggested_questions),
    warnings: parseJson(d.warnings),
    createdAt: d.created_at,
    updatedAt: d.updated_at,
  };
}

/** Removes a document's passages and anything derived from them that was shown in chat. */
export function purgeDocumentContent(db: DB, documentId: string) {
  db.prepare("DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE document_id = ?)").run(documentId);
  db.prepare("DELETE FROM chunks WHERE document_id = ?").run(documentId);
}

function scrubAnswers(db: DB, documentId: string, reason: string) {
  db.prepare(
    `UPDATE messages SET content = ?, citations = '[]', status = 'removed'
     WHERE id IN (SELECT message_id FROM message_sources WHERE document_id = ?)`,
  ).run(reason, documentId);
  db.prepare("DELETE FROM message_sources WHERE document_id = ?").run(documentId);
}

export function documentsRouter(db: DB, ingestor: Ingestor) {
  const r = Router();

  const single = (req: any, res: any, next: any) =>
    upload.single("file")(req, res, (err: any) => {
      if (err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: `File is too large. The limit is ${config.maxUploadBytes / 1024 / 1024} MB.` });
      if (err) return res.status(400).json({ error: "Upload failed." });
      next();
    });

  r.get("/", (req, res) => {
    const rows = db.prepare("SELECT * FROM documents WHERE user_id = ? ORDER BY updated_at DESC").all(req.userId!);
    res.json({ documents: rows.map(present) });
  });

  r.get("/:id", (req, res) => {
    const d = db.prepare("SELECT * FROM documents WHERE id = ? AND user_id = ?").get(req.params.id, req.userId!);
    if (!d) return res.status(404).json({ error: "Document not found." });
    const versions = db.prepare("SELECT version, filename, size_bytes, uploaded_at FROM document_versions WHERE document_id = ? ORDER BY version DESC").all(req.params.id);
    res.json({ document: present(d), versions });
  });

  /**
   * Upload. If the user already has a document with the same file name (or passes replaceId),
   * this becomes a new version of it: the old version's passages stop being searchable immediately.
   */
  r.post("/", single, (req, res) => {
    const file = req.file;
    if (!file) return res.status(400).json({ error: "Choose a file to upload." });
    const filename = Buffer.from(file.originalname, "latin1").toString("utf8").slice(0, 255);
    let kind;
    try {
      kind = detectKind(filename, file.buffer);
    } catch (e) {
      return res.status(400).json({ error: (e as ExtractionError).message });
    }
    const userId = req.userId!;
    const replaceId = typeof req.body?.replaceId === "string" ? req.body.replaceId : undefined;
    const existing = (
      replaceId
        ? db.prepare("SELECT id, version, title FROM documents WHERE id = ? AND user_id = ?").get(replaceId, userId)
        : db.prepare("SELECT id, version, title FROM documents WHERE filename = ? AND user_id = ?").get(filename, userId)
    ) as { id: string; version: number; title: string } | undefined;
    if (replaceId && !existing) return res.status(404).json({ error: "Document not found." });

    const title = existing?.title ?? filename.replace(/\.[^.]+$/, "");
    let id: string;
    let version: number;
    tx(db, () => {
      if (existing) {
        id = existing.id;
        version = existing.version + 1;
        purgeDocumentContent(db, id); // old version is out of search from this moment
        scrubAnswers(db, id, "This answer was removed because a newer version of its source document was uploaded. Ask again to get an answer from the new version.");
        db.prepare(
          "UPDATE documents SET version=?, filename=?, mime=?, size_bytes=?, status='processing', error=NULL, summary=NULL, suggested_questions=NULL, warnings=NULL, chunk_count=NULL, page_count=NULL, updated_at=datetime('now') WHERE id=?",
        ).run(version, filename, SUPPORTED[kind], file.size, id);
      } else {
        id = crypto.randomUUID();
        version = 1;
        db.prepare("INSERT INTO documents (id, user_id, title, filename, mime, size_bytes, status) VALUES (?,?,?,?,?,?, 'processing')").run(
          id, userId, title, filename, SUPPORTED[kind], file.size,
        );
      }
      db.prepare("INSERT INTO document_versions (document_id, version, filename, size_bytes) VALUES (?,?,?,?)").run(id, version, filename, file.size);
    });
    ingestor.enqueue({ documentId: id!, userId, version: version!, title, kind, buffer: file.buffer });
    const d = db.prepare("SELECT * FROM documents WHERE id = ?").get(id!);
    res.status(existing ? 200 : 201).json({ document: present(d), replaced: Boolean(existing) });
  });

  r.patch("/:id", (req, res) => {
    const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 200) : "";
    if (!title) return res.status(400).json({ error: "Title can't be empty." });
    const info = db.prepare("UPDATE documents SET title = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?").run(title, req.params.id, req.userId!);
    if (!info.changes) return res.status(404).json({ error: "Document not found." });
    res.json({ ok: true });
  });

  /** Delete means gone: passages, keyword index, version history, and chat answers that quoted it. */
  r.delete("/:id", (req, res) => {
    const d = db.prepare("SELECT id FROM documents WHERE id = ? AND user_id = ?").get(req.params.id, req.userId!);
    if (!d) return res.status(404).json({ error: "Document not found." });
    tx(db, () => {
      purgeDocumentContent(db, req.params.id);
      scrubAnswers(db, req.params.id, "This answer was removed because its source document was deleted.");
      db.prepare("DELETE FROM documents WHERE id = ?").run(req.params.id);
    });
    res.json({ ok: true });
  });

  return r;
}
