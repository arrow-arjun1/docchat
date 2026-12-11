import { config } from "../config.js";
import { EmbedTask, GenerateOptions, LLMProvider, normalize } from "./provider.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(pathname: string, body: unknown): Promise<any> {
  let lastErr = "";
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(`${BASE}/${pathname}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": config.geminiApiKey },
      body: JSON.stringify(body),
    });
    if (res.ok) return res.json();
    lastErr = `${res.status} ${(await res.text()).slice(0, 500)}`;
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
    const model = `models/${config.geminiEmbedModel}`;
    for (let i = 0; i < texts.length; i += 100) {
      const batch = texts.slice(i, i + 100);
      const data = await call(`${model}:batchEmbedContents`, {
        requests: batch.map((text) => ({
          model,
          content: { parts: [{ text }] },
          taskType: task === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
          outputDimensionality: config.embedDim,
        })),
      });
      for (const e of data.embeddings) out.push(normalize(Float32Array.from(e.values)));
    }
    return out;
  }

  async generate(opts: GenerateOptions): Promise<string> {
    const data = await call(`models/${config.geminiChatModel}:generateContent`, {
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: opts.turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
      generationConfig: {
        temperature: opts.temperature ?? 0.1,
        ...(opts.jsonSchema
          ? { responseMimeType: "application/json", responseSchema: opts.jsonSchema }
          : {}),
      },
    });
    const parts = data?.candidates?.[0]?.content?.parts ?? [];
    const text = parts.map((p: any) => p.text ?? "").join("");
    if (!text) throw new Error(`Gemini returned no text (finishReason: ${data?.candidates?.[0]?.finishReason ?? "unknown"})`);
    return text;
  }
}
