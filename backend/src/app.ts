import cookieParser from "cookie-parser";
import express, { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import { authRouter, requireAuth } from "./auth.js";
import type { DB } from "./db.js";
import { Ingestor } from "./ingest/pipeline.js";
import type { LLMProvider } from "./llm/index.js";
import { chatRouter } from "./routes/chat.js";
import { documentsRouter } from "./routes/documents.js";

export function createApp(db: DB, llm: LLMProvider) {
  const ingestor = new Ingestor(db, llm);
  const app = express();
  app.disable("x-powered-by");
  // Behind a host proxy and Next.js, so the client IP (used for login rate limits) is in X-Forwarded-For.
  if (process.env.NODE_ENV === "production") app.set("trust proxy", true);
  app.use(helmet());
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  app.get("/api/health", (_req, res) => res.json({ ok: true, provider: llm.name }));
  app.use("/api/auth", authRouter(db));
  app.use("/api/documents", requireAuth, documentsRouter(db, ingestor));
  app.use("/api/chat", requireAuth, chatRouter(db, llm));
  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found." }));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: "Something went wrong." });
  });

  return { app, ingestor };
}
