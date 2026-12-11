import { config } from "../config.js";
import { EmbedTask, GenerateOptions, LLMProvider, normalize } from "./provider.js";

/**
 * Deterministic offline provider for tests and for trying the app without an API key.
 * Embeddings are hashed bags of words; "generation" extracts the best-matching sentence.
 */
const words = (s: string) => s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];

function hash(w: string): number {
  let h = 2166136261;
  for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 16777619);
  return Math.abs(h) % config.embedDim;
}

export class FakeProvider implements LLMProvider {
  name = "fake";

  async embed(texts: string[], _task: EmbedTask): Promise<Float32Array[]> {
    return texts.map((t) => {
      const v = new Float32Array(config.embedDim);
      for (const w of words(t)) v[hash(w)] += 1;
      v[0] += 0.01; // never all-zero
      return normalize(v);
    });
  }

  async generate(opts: GenerateOptions): Promise<string> {
    const props = (opts.jsonSchema?.properties ?? {}) as Record<string, unknown>;
    const prompt = opts.turns.map((t) => t.text).join("\n");
    if ("summary" in props) {
      return JSON.stringify({ summary: "Offline summary (fake provider).", suggested_questions: ["What is this document about?"] });
    }
    if ("standalone_question" in props) {
      const q = prompt.match(/Follow-up question:\s*([\s\S]*)$/)?.[1]?.trim() ?? prompt;
      return JSON.stringify({ standalone_question: q });
    }
    // Answer: pick the sentence sharing the most words with the question.
    const question = prompt.match(/<question>([\s\S]*?)<\/question>/)?.[1] ?? "";
    const qWords = new Set(words(question));
    let best = { score: 0, source: 0, sentence: "" };
    for (const m of prompt.matchAll(/<source id="(\d+)"[^>]*>([\s\S]*?)<\/source>/g)) {
      for (const sentence of m[2].split(/(?<=[.!?])\s+|\n+/)) {
        const score = new Set(words(sentence).filter((w) => qWords.has(w))).size;
        if (score > best.score) best = { score, source: Number(m[1]), sentence: sentence.trim() };
      }
    }
    if (best.score < 2) return JSON.stringify({ status: "not_found", answer: "", citations: [] });
    return JSON.stringify({
      status: "answered",
      answer: `${best.sentence} [${best.source}]`,
      citations: [{ source: best.source, quote: best.sentence }],
    });
  }
}
