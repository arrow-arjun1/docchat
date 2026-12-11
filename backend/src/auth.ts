import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { NextFunction, Request, Response, Router } from "express";
import { rateLimit } from "express-rate-limit";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { config } from "./config.js";
import type { DB } from "./db.js";

const COOKIE = "session";
const secret = config.jwtSecret || crypto.randomBytes(32).toString("hex");
if (!config.jwtSecret) console.warn("[auth] JWT_SECRET not set: using a random one, so logins reset when the server restarts.");

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

const Credentials = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
});

function setSession(res: Response, userId: string) {
  const token = jwt.sign({ sub: userId }, secret, { expiresIn: "7d" });
  res.cookie(COOKIE, token, {
    httpOnly: true, // not readable by page scripts
    sameSite: "lax",
    secure: config.isProduction,
    maxAge: 7 * 24 * 3600 * 1000,
    path: "/",
  });
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (!token) return res.status(401).json({ error: "Please log in." });
  try {
    const payload = jwt.verify(token, secret) as { sub: string };
    req.userId = payload.sub;
    next();
  } catch {
    res.status(401).json({ error: "Your session has expired. Please log in again." });
  }
}

export function authRouter(db: DB) {
  const r = Router();
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: process.env.NODE_ENV === "test" ? 1000 : 30, standardHeaders: true, legacyHeaders: false });

  r.post("/signup", limiter, async (req, res) => {
    const parsed = Credentials.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { email, password } = parsed.data;
    const exists = db.prepare("SELECT 1 FROM users WHERE email = ?").get(email);
    if (exists) return res.status(409).json({ error: "An account with this email already exists. Log in instead." });
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)").run(id, email, await bcrypt.hash(password, 12));
    setSession(res, id);
    res.status(201).json({ user: { id, email } });
  });

  r.post("/login", limiter, async (req, res) => {
    const parsed = Credentials.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Wrong email or password." });
    const { email, password } = parsed.data;
    const user = db.prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email) as { id: string; password_hash: string } | undefined;
    // Same message either way, so the form can't be used to find out who has an account.
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: "Wrong email or password." });
    setSession(res, user.id);
    res.json({ user: { id: user.id, email } });
  });

  r.post("/logout", (_req, res) => {
    res.clearCookie(COOKIE, { path: "/" });
    res.json({ ok: true });
  });

  r.get("/me", requireAuth, (req, res) => {
    const user = db.prepare("SELECT id, email FROM users WHERE id = ?").get(req.userId!) as { id: string; email: string } | undefined;
    if (!user) return res.status(401).json({ error: "Please log in." });
    res.json({ user });
  });

  /** Deletes the account and everything in it. */
  r.delete("/account", requireAuth, (req, res) => {
    const id = req.userId!;
    db.exec("BEGIN");
    try {
      db.prepare("DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE user_id = ?)").run(id);
      db.prepare("DELETE FROM chunks WHERE user_id = ?").run(id);
      db.prepare("DELETE FROM users WHERE id = ?").run(id); // cascades to documents, conversations, messages
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    res.clearCookie(COOKIE, { path: "/" });
    res.json({ ok: true });
  });

  return r;
}
