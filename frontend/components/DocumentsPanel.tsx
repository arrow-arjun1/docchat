"use client";

import { DragEvent, useRef, useState } from "react";
import { api, Doc, formatBytes } from "@/lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md,.csv";

function StatusBadge({ doc }: { doc: Doc }) {
  if (doc.status === "processing")
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" /> Processing
      </span>
    );
  if (doc.status === "failed") return <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-700">Failed</span>;
  return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700">Ready</span>;
}

export default function DocumentsPanel({
  docs,
  refresh,
  onAsk,
}: {
  docs: Doc[];
  refresh: () => Promise<void>;
  onAsk: (q: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [uploading, setUploading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  async function upload(files: FileList | File[], replace?: string) {
    setNotice(null);
    for (const file of Array.from(files)) {
      const form = new FormData();
      form.append("file", file);
      if (replace) form.append("replaceId", replace);
      setUploading((n) => n + 1);
      try {
        const res = await api<{ document: Doc; replaced: boolean }>("/documents", { method: "POST", body: form });
        if (res.replaced)
          setNotice({ kind: "ok", text: `“${res.document.title}” updated to version ${res.document.version}. Only the new version will be used for answers.` });
        await refresh();
      } catch (e) {
        setNotice({ kind: "error", text: `${file.name}: ${(e as Error).message}` });
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  async function remove(doc: Doc) {
    if (!confirm(`Delete “${doc.title}”?\n\nThe document, everything extracted from it, and any chat answers that quoted it will be permanently removed.`)) return;
    try {
      await api(`/documents/${doc.id}`, { method: "DELETE" });
      setNotice({ kind: "ok", text: `“${doc.title}” was deleted.` });
      await refresh();
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-slate-200 px-4 py-3">
        <h2 className="font-semibold">Your documents</h2>
        <p className="text-xs text-slate-500">Private to your account. PDF, Word, TXT, Markdown, CSV · up to 25 MB.</p>
      </div>

      <div className="p-4 pb-2">
        <button
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-5 text-sm transition ${
            dragging ? "border-indigo-500 bg-indigo-50" : "border-slate-300 hover:border-indigo-400 hover:bg-slate-50"
          }`}
        >
          <span className="text-2xl">⬆</span>
          <span className="font-medium text-slate-700">{uploading ? `Uploading ${uploading} file${uploading > 1 ? "s" : ""}…` : "Upload documents"}</span>
          <span className="text-xs text-slate-500">Click or drag files here</span>
        </button>
        <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { if (e.target.files) upload(e.target.files); e.target.value = ""; }} />
        <input
          ref={versionInput}
          type="file"
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            if (e.target.files && replaceId) upload(e.target.files, replaceId);
            e.target.value = "";
            setReplaceId(null);
          }}
        />
        <p className="mt-2 text-[11px] leading-snug text-slate-500">Uploading a file with the same name as an existing one replaces it as a new version.</p>
        {notice && (
          <p className={`mt-2 rounded-lg px-3 py-2 text-xs ${notice.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{notice.text}</p>
        )}
      </div>

      <ul className="flex-1 space-y-2 overflow-y-auto px-4 pb-4">
        {docs.length === 0 && <li className="py-8 text-center text-sm text-slate-500">No documents yet.</li>}
        {docs.map((d) => (
          <li key={d.id} className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex items-start justify-between gap-2">
              <button onClick={() => setOpen(open === d.id ? null : d.id)} className="min-w-0 text-left">
                <p className="truncate text-sm font-medium" title={d.filename}>{d.title}</p>
                <p className="text-[11px] text-slate-500">
                  v{d.version} · {formatBytes(d.sizeBytes)}
                  {d.pageCount ? ` · ${d.pageCount} pages` : ""}
                </p>
              </button>
              <StatusBadge doc={d} />
            </div>

            {d.status === "failed" && d.error && <p className="mt-2 text-xs text-red-700">{d.error}</p>}
            {d.warnings.length > 0 && (
              <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">⚠ {d.warnings[0]}</p>
            )}

            {open === d.id && d.status === "ready" && (
              <div className="mt-2 space-y-2 border-t border-slate-100 pt-2">
                {d.summary && <p className="text-xs leading-relaxed text-slate-700">{d.summary}</p>}
                {d.suggestedQuestions.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Try asking</p>
                    {d.suggestedQuestions.map((q) => (
                      <button key={q} onClick={() => onAsk(q)} className="block w-full rounded-md bg-slate-50 px-2 py-1 text-left text-xs text-indigo-700 hover:bg-indigo-50">
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="mt-2 flex gap-3 text-[11px]">
              {d.status === "ready" && (
                <button onClick={() => setOpen(open === d.id ? null : d.id)} className="text-slate-600 hover:text-slate-900">
                  {open === d.id ? "Hide summary" : "Summary"}
                </button>
              )}
              <button
                onClick={() => { setReplaceId(d.id); versionInput.current?.click(); }}
                className="text-slate-600 hover:text-slate-900"
              >
                Upload new version
              </button>
              <button onClick={() => remove(d)} className="ml-auto text-red-600 hover:text-red-800">Delete</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
