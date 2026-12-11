"use client";

import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import AnswerText from "./AnswerText";
import { Citation, Doc, Message, pages } from "@/lib/api";

const STATUS: Record<string, { label: string; cls: string }> = {
  answered: { label: "✓ Verified against your documents", cls: "bg-emerald-50 text-emerald-700" },
  not_found: { label: "Not found in your documents", cls: "bg-slate-100 text-slate-600" },
  unverified: { label: "Couldn't verify an answer", cls: "bg-amber-50 text-amber-800" },
  no_documents: { label: "No documents yet", cls: "bg-slate-100 text-slate-600" },
  removed: { label: "Removed", cls: "bg-slate-100 text-slate-500" },
};

function AssistantMessage({ m, onCite }: { m: Message; onCite: (c: Citation) => void }) {
  const s = m.status ? STATUS[m.status] : null;
  const verified = m.status === "answered";
  return (
    <div className="max-w-3xl">
      {s && <span className={`mb-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${s.cls}`}>{s.label}</span>}
      <div className={`rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-4 py-3 text-[15px] shadow-sm ${m.status === "removed" ? "italic text-slate-500" : ""}`}>
        <AnswerText text={m.content} citations={m.citations} onCite={onCite} />
      </div>
      {m.citations.length > 0 && (
        <div className="mt-2 space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{verified ? "Sources" : "Closest passages"}</p>
          {m.citations.map((c) => (
            <button
              key={c.n}
              onClick={() => onCite(c)}
              className="flex w-full items-start gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-sm hover:border-indigo-300 hover:bg-indigo-50/40"
            >
              {verified && <span className="mt-0.5 flex h-5 min-w-5 items-center justify-center rounded-md bg-indigo-100 text-[11px] font-semibold text-indigo-700">{c.n}</span>}
              <span className="min-w-0">
                <span className="font-medium">{c.title}</span>
                <span className="text-slate-500">
                  {" "}· v{c.version}
                  {pages(c) && ` · ${pages(c)}`}
                </span>
                <span className="mt-0.5 block truncate text-xs text-slate-600">{c.quote ? `“${c.quote}”` : c.text.slice(0, 160)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Chat({
  messages,
  docs,
  pending,
  error,
  draft,
  setDraft,
  scope,
  setScope,
  onSend,
  onCite,
}: {
  messages: Message[];
  docs: Doc[];
  pending: boolean;
  error: string;
  draft: string;
  setDraft: (s: string) => void;
  scope: string[];
  setScope: (ids: string[]) => void;
  onSend: (q: string) => void;
  onCite: (c: Citation) => void;
}) {
  const bottom = useRef<HTMLDivElement>(null);
  const [scopeOpen, setScopeOpen] = useState(false);
  const ready = docs.filter((d) => d.status === "ready");

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, pending]);

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (draft.trim() && !pending) onSend(draft.trim());
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  const suggestions = [...new Set(ready.flatMap((d) => d.suggestedQuestions.slice(0, 1)))].slice(0, 4);
  const scopeLabel = scope.length === 0 ? "All documents" : scope.length === 1 ? docs.find((d) => d.id === scope[0])?.title ?? "1 document" : `${scope.length} documents`;

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 overflow-y-auto px-4 py-6 md:px-8">
        {messages.length === 0 && !pending ? (
          <div className="mx-auto mt-16 max-w-xl text-center">
            <h2 className="text-2xl font-semibold">Ask your documents</h2>
            <p className="mt-2 text-slate-500">
              Answers come only from your files. Every answer shows its sources, and quotes are checked word for word. If the answer isn't in your documents, you'll be told so.
            </p>
            {ready.length === 0 ? (
              <p className="mt-6 rounded-xl bg-indigo-50 px-4 py-3 text-sm text-indigo-800">Start by uploading a document in the panel on the right.</p>
            ) : (
              suggestions.length > 0 && (
                <div className="mt-6 grid gap-2 sm:grid-cols-2">
                  {suggestions.map((q) => (
                    <button key={q} onClick={() => onSend(q)} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left text-sm hover:border-indigo-300">
                      {q}
                    </button>
                  ))}
                </div>
              )
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-6">
            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-indigo-600 px-4 py-2.5 text-[15px] text-white">{m.content}</div>
                </div>
              ) : (
                <AssistantMessage key={m.id} m={m} onCite={onCite} />
              ),
            )}
            {pending && (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <span className="flex gap-1">
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.3s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.15s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400" />
                </span>
                Searching your documents and checking sources…
              </div>
            )}
          </div>
        )}
        <div ref={bottom} />
      </div>

      <form onSubmit={submit} className="border-t border-slate-200 bg-white px-4 py-3 md:px-8">
        <div className="mx-auto max-w-3xl">
          {error && <p role="alert" className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="relative mb-2">
            <button type="button" onClick={() => setScopeOpen(!scopeOpen)} className="rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:bg-slate-50">
              Searching: <span className="font-medium text-slate-800">{scopeLabel}</span> ▾
            </button>
            {scopeOpen && (
              <div className="absolute bottom-9 left-0 z-10 max-h-72 w-72 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
                <label className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={scope.length === 0} onChange={() => setScope([])} /> All documents
                </label>
                {ready.map((d) => (
                  <label key={d.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={scope.includes(d.id)}
                      onChange={(e) => setScope(e.target.checked ? [...scope, d.id] : scope.filter((x) => x !== d.id))}
                    />
                    <span className="truncate">{d.title}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-end gap-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              rows={1}
              maxLength={2000}
              placeholder="Ask a question about your documents…"
              className="max-h-40 min-h-11 flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2.5 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
            <button disabled={pending || !draft.trim()} className="h-11 rounded-xl bg-indigo-600 px-5 font-medium text-white hover:bg-indigo-700 disabled:opacity-50">
              Ask
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
