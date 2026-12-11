export interface User {
  id: string;
  email: string;
}

export interface Doc {
  id: string;
  title: string;
  filename: string;
  sizeBytes: number;
  version: number;
  status: "processing" | "ready" | "failed";
  error: string | null;
  pageCount: number | null;
  chunkCount: number | null;
  summary: string | null;
  suggestedQuestions: string[];
  warnings: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Citation {
  n: number;
  documentId: string;
  title: string;
  version: number;
  pageStart: number | null;
  pageEnd: number | null;
  quote: string;
  text: string;
}

export type AnswerStatus = "answered" | "not_found" | "unverified" | "no_documents" | "removed";

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: AnswerStatus | null;
  citations: Citation[];
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  updated_at: string;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: "same-origin",
    headers: isForm ? init.headers : { "content-type": "application/json", ...init.headers },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "Something went wrong. Please try again.");
  return data as T;
}

export function pages(c: { pageStart: number | null; pageEnd: number | null }): string {
  if (!c.pageStart) return "";
  return c.pageEnd && c.pageEnd !== c.pageStart ? `pp. ${c.pageStart}–${c.pageEnd}` : `p. ${c.pageStart}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
