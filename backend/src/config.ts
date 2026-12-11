import path from "node:path";

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v !== undefined && v !== "") return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable ${name}`);
}

const isTest = process.env.NODE_ENV === "test";

export const config = {
  port: Number(env("PORT", "4000")),
  dataDir: path.resolve(env("DATA_DIR", path.join(process.cwd(), "..", "data"))),
  // A random fallback means sessions reset on restart: fine for local use, set JWT_SECRET in production.
  jwtSecret: env("JWT_SECRET", isTest ? "test-secret" : ""),
  isProduction: process.env.NODE_ENV === "production",
  // "gemini" (real) or "fake" (deterministic offline provider used by tests)
  llmProvider: env("LLM_PROVIDER", isTest ? "fake" : "gemini"),
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  geminiChatModel: env("GEMINI_CHAT_MODEL", "gemini-flash-lite-latest"),
  geminiEmbedModel: env("GEMINI_EMBED_MODEL", "gemini-embedding-001"),
  embedDim: 768,
  maxUploadBytes: 25 * 1024 * 1024,
  retrieval: {
    candidates: 30, // per retriever (vector and keyword)
    finalK: 8, // passages sent to the model
  },
};
