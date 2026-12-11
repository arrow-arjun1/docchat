import { config } from "../config.js";
import { EmbedTask, GenerateOptions, LLMProvider, normalize } from "./provider.js";

// Gemini's OpenAI-compatible endpoint: plain "Authorization: Bearer <API key>" auth.
const BASE = "https://generativelanguage.googleapis.com/v1beta/openai";

export class QuotaError extends Error {
  constructor() {
    super("The AI service's daily limit for this API key has been reached. Try again tomorrow, or use a key with billing enabled.");
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(pathname: string, body: unknown): Promise<any> {
  let lastErr = "";
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(`${BASE}/${pathname}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.geminiApiKey}` },
      body: JSON.stringify(body),
    });
    if (res.ok) return res.json();
    const text = await res.text();
    lastErr = `${res.status} ${text.slice(0, 500)}`;
    // A daily free-tier quota won't recover by retrying: fail fast with a clear message.
    if (res.status === 429 && /per ?day/i.test(text)) throw new QuotaError();
    // Rate limits and transient errors: back off and retry.
    if (res.status === 429 || res.status >= 500) {
      await sleep(Math.min(30_000, 1000 * 2 ** attempt));
      continue;
    }
    break;
  }
  throw new Error(`Gemini API error: ${lastErr}`);
}

export class GeminiProvider implements LLMProvider {
  name = "gemini";

  async embed(texts: string[], task: EmbedTask): Promise<Float32Array[]> {
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += 100) {
      const batch = texts.slice(i, i + 100);
      // The compatible endpoint has no task type, so mark queries in the text itself.
      const input = task === "query" ? batch.map((t) => `Question: ${t}`) : batch;
      const data = await call("embeddings", { model: config.geminiEmbedModel, input, dimensions: config.embedDim });
      const rows = [...data.data].sort((a: any, b: any) => a.index - b.index);
      for (const e of rows) out.push(normalize(Float32Array.from(e.embedding)));
    }
    return out;
  }

  async generate(opts: GenerateOptions): Promise<string> {
    const data = await call("chat/completions", {
      model: config.geminiChatModel,
      temperature: opts.temperature ?? 0.1,
      messages: [
        { role: "system", content: opts.system },
        ...opts.turns.map((t) => ({ role: t.role === "model" ? "assistant" : "user", content: t.text })),
      ],
      ...(opts.jsonSchema ? { response_format: { type: "json_schema", json_schema: { name: "output", schema: opts.jsonSchema } } } : {}),
    });
    const choice = data?.choices?.[0];
    const text = choice?.message?.content ?? "";
    if (!text) throw new Error(`Gemini returned no text (finish_reason: ${choice?.finish_reason ?? "unknown"})`);
    return text;
  }
}
