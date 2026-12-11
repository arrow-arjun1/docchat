import { Fragment, ReactNode } from "react";
import type { Citation } from "@/lib/api";

/** Renders **bold** and [n] citation markers as React nodes (never as raw HTML). */
function inline(text: string, citations: Citation[], onCite: (c: Citation) => void, key: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\[\d+\])/g).map((part, i) => {
    const k = `${key}-${i}`;
    const cite = part.match(/^\[(\d+)\]$/);
    if (cite) {
      const c = citations.find((x) => x.n === Number(cite[1]));
      if (!c) return null;
      return (
        <button
          key={k}
          onClick={() => onCite(c)}
          title={`${c.title}${c.quote ? `: “${c.quote}”` : ""}`}
          className="mx-0.5 inline-flex h-5 min-w-5 -translate-y-px items-center justify-center rounded-md bg-indigo-100 px-1 align-middle text-[11px] font-semibold text-indigo-700 hover:bg-indigo-200"
        >
          {c.n}
        </button>
      );
    }
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={k}>{part.slice(2, -2)}</strong>;
    return <Fragment key={k}>{part}</Fragment>;
  });
}

export default function AnswerText({ text, citations, onCite }: { text: string; citations: Citation[]; onCite: (c: Citation) => void }) {
  const blocks: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={`ul-${blocks.length}`} className="my-2 list-disc space-y-1 pl-5">{list}</ul>);
    list = [];
  };
  text.split("\n").forEach((line, i) => {
    const item = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    if (item) {
      list.push(<li key={i}>{inline(item[1], citations, onCite, `l${i}`)}</li>);
      return;
    }
    flush();
    if (line.trim()) blocks.push(<p key={i} className="my-2 first:mt-0 last:mb-0">{inline(line, citations, onCite, `p${i}`)}</p>);
  });
  flush();
  return <div className="leading-relaxed">{blocks}</div>;
}
