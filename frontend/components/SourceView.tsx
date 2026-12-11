import { ReactNode } from "react";
import { Citation, pages } from "@/lib/api";

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Finds the quote inside the passage (ignoring punctuation/case) and highlights it. */
function highlight(text: string, quote: string): ReactNode {
  const parts = quote.split(/\.\.\.|…/).map((p) => p.trim()).filter((p) => norm(p).length > 3);
  if (!parts.length) return text;
  // Map each normalised character back to its index in the original text.
  const map: number[] = [];
  let normText = "";
  let lastSpace = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i].toLowerCase();
    if (/[\p{L}\p{N}]/u.test(ch)) {
      normText += ch;
      map.push(i);
      lastSpace = false;
    } else if (!lastSpace) {
      normText += " ";
      map.push(i);
      lastSpace = true;
    }
  }
  const ranges: [number, number][] = [];
  for (const p of parts) {
    const n = norm(p);
    const at = normText.indexOf(n);
    if (at >= 0) ranges.push([map[at], map[at + n.length - 1] + 1]);
  }
  if (!ranges.length) return text;
  ranges.sort((a, b) => a[0] - b[0]);
  const out: ReactNode[] = [];
  let pos = 0;
  ranges.forEach(([s, e], i) => {
    if (s < pos) return;
    out.push(text.slice(pos, s));
    out.push(<mark key={i} className="rounded bg-amber-200/80 px-0.5">{text.slice(s, e)}</mark>);
    pos = e;
  });
  out.push(text.slice(pos));
  return out;
}

export default function SourceView({ citation, onClose }: { citation: Citation; onClose: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Source {citation.quote ? citation.n : ""}</p>
          <p className="truncate font-medium">{citation.title}</p>
          <p className="text-xs text-slate-500">
            Version {citation.version}
            {pages(citation) && ` · ${pages(citation)}`}
          </p>
        </div>
        <button onClick={onClose} className="rounded-lg px-2 py-1 text-sm text-slate-600 hover:bg-slate-100">
          ← Documents
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        {citation.quote ? (
          <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            The highlighted text was checked word for word against your document.
          </p>
        ) : (
          <p className="mb-3 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
            This is a passage that looked related to your question. It was not used to state an answer.
          </p>
        )}
        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-800">
          {citation.quote ? highlight(citation.text, citation.quote) : citation.text}
        </pre>
        <p className="mt-4 text-xs text-slate-400">Tables are shown with “|” between cells.</p>
      </div>
    </div>
  );
}
