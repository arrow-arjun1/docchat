import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { answerQuestion, HistoryTurn } from "../answer.js";
import type { DB } from "../db.js";
import { tx } from "../db.js";
import type { LLMProvider } from "../llm/index.js";
import { QuotaError } from "../llm/gemini.js";

const Ask = z.object({
  conversationId: z.string().nullish(),
  question: z.string().trim().min(1, "Type a question.").max(2000, "Question is too long."),
  documentIds: z.array(z.string()).max(200).nullish(),
});

function presentMessage(m: any) {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    status: m.status,
    citations: m.citations ? JSON.parse(m.citations) : [],
    createdAt: m.created_at,
  };
}

export function chatRouter(db: DB, llm: LLMProvider) {
  const r = Router();

  r.get("/conversations", (req, res) => {
    const rows = db.prepare("SELECT id, title, updated_at FROM conversations WHERE user_id = ? ORDER BY updated_at DESC").all(req.userId!);
    res.json({ conversations: rows });
  });

  r.get("/conversations/:id", (req, res) => {
    const c = db.prepare("SELECT id, title FROM conversations WHERE id = ? AND user_id = ?").get(req.params.id, req.userId!);
    if (!c) return res.status(404).json({ error: "Conversation not found." });
    const msgs = db.prepare("SELECT * FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at, rowid").all(req.params.id, req.userId!);
    res.json({ conversation: c, messages: msgs.map(presentMessage) });
  });

  r.delete("/conversations/:id", (req, res) => {
    const info = db.prepare("DELETE FROM conversations WHERE id = ? AND user_id = ?").run(req.params.id, req.userId!);
    if (!info.changes) return res.status(404).json({ error: "Conversation not found." });
    res.json({ ok: true });
  });

  r.post("/ask", async (req, res) => {
    const parsed = Ask.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { question, documentIds } = parsed.data;
    const userId = req.userId!;

    let conversationId = parsed.data.conversationId;
    if (conversationId) {
      const c = db.prepare("SELECT 1 FROM conversations WHERE id = ? AND user_id = ?").get(conversationId, userId);
      if (!c) return res.status(404).json({ error: "Conversation not found." });
    } else {
      conversationId = crypto.randomUUID();
      db.prepare("INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)").run(conversationId, userId, question.slice(0, 80));
    }

    // Only answered turns are useful context for follow-ups.
    const history = (
      db
        .prepare("SELECT role, content, status FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 8")
        .all(conversationId) as { role: "user" | "assistant"; content: string; status: string | null }[]
    )
      .reverse()
      .filter((m) => m.role === "user" || m.status === "answered")
      .map((m): HistoryTurn => ({ role: m.role, content: m.content }));

    let answer;
    try {
      answer = await answerQuestion(db, llm, userId, question, history, documentIds ?? undefined);
    } catch (e) {
      console.error("[chat] answer failed:", e);
      const quota = e instanceof QuotaError;
      return res.status(quota ? 429 : 502).json({ error: quota ? e.message : "The AI service didn't respond. Please try again in a moment.", conversationId });
    }

    const userMsg = { id: crypto.randomUUID(), role: "user", content: question, status: null, citations: null };
    const botMsg = { id: crypto.randomUUID(), role: "assistant", content: answer.content, status: answer.status, citations: JSON.stringify(answer.citations) };
    tx(db, () => {
      const ins = db.prepare("INSERT INTO messages (id, conversation_id, user_id, role, content, status, citations) VALUES (?,?,?,?,?,?,?)");
      ins.run(userMsg.id, conversationId!, userId, userMsg.role, userMsg.content, null, null);
      ins.run(botMsg.id, conversationId!, userId, botMsg.role, botMsg.content, botMsg.status, botMsg.citations);
      const src = db.prepare("INSERT OR IGNORE INTO message_sources (message_id, document_id) VALUES (?, ?)");
      for (const c of answer.citations) src.run(botMsg.id, c.documentId);
      db.prepare("UPDATE conversations SET updated_at = datetime('now') WHERE id = ?").run(conversationId!);
    });

    res.json({
      conversationId,
      messages: [
        presentMessage({ ...userMsg, created_at: new Date().toISOString() }),
        presentMessage({ ...botMsg, created_at: new Date().toISOString() }),
      ],
    });
  });

  return r;
}
