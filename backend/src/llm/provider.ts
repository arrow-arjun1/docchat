export type EmbedTask = "document" | "query";

export interface ChatTurn {
  role: "user" | "model";
  text: string;
}

export interface GenerateOptions {
  system: string;
  turns: ChatTurn[];
  /** JSON schema (OpenAPI subset) the model must follow; output is parsed JSON. */
  jsonSchema?: Record<string, unknown>;
  temperature?: number;
}

export interface LLMProvider {
  name: string;
  embed(texts: string[], task: EmbedTask): Promise<Float32Array[]>;
  generate(opts: GenerateOptions): Promise<string>;
}

export function normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}
