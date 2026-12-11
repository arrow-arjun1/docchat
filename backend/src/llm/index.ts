import { config } from "../config.js";
import { FakeProvider } from "./fake.js";
import { GeminiProvider } from "./gemini.js";
import { LLMProvider } from "./provider.js";

export function createProvider(): LLMProvider {
  if (config.llmProvider === "fake") return new FakeProvider();
  if (!config.geminiApiKey) {
    throw new Error("GEMINI_API_KEY is not set. Put it in the .env file (see README), or set LLM_PROVIDER=fake to try the app offline.");
  }
  return new GeminiProvider();
}

export type { LLMProvider } from "./provider.js";
