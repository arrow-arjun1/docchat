"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import Chat from "@/components/Chat";
import DocumentsPanel from "@/components/DocumentsPanel";
import SourceView from "@/components/SourceView";
import { api, ApiError, Citation, Conversation, Doc, Message, User } from "@/lib/api";

export default function Home() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [scope, setScope] = useState<string[]>([]);
  const [source, setSource] = useState<Citation | null>(null);
  const [panel, setPanel] = useState<"chats" | "docs" | null>(null); // mobile drawers

  const onAuthError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) router.replace("/login");
      else throw e;
    },
    [router],
  );

  const refreshDocs = useCallback(async () => {
    const r = await api<{ documents: Doc[] }>("/documents").catch(onAuthError);
    if (r) setDocs(r.documents);
  }, [onAuthError]);

  const refreshConversations = useCallback(async () => {
    const r = await api<{ conversations: Conversation[] }>("/chat/conversations").catch(onAuthError);
    if (r) setConversations(r.conversations);
  }, [onAuthError]);

  useEffect(() => {
    api<{ user: User }>("/auth/me")
      .then((r) => {
        setUser(r.user);
        refreshDocs();
        refreshConversations();
      })
      .catch(() => router.replace("/login"));
  }, [router, refreshDocs, refreshConversations]);

  // Poll while anything is processing.
  useEffect(() => {
    if (!docs.some((d) => d.status === "processing")) return;
    const t = setInterval(refreshDocs, 2000);
    return () => clearInterval(t);
  }, [docs, refreshDocs]);

  // Drop deleted documents from the chat scope.
  useEffect(() => {
    setScope((s) => s.filter((id) => docs.some((d) => d.id === id && d.status === "ready")));
  }, [docs]);

  async function openConversation(id: string) {
    setPanel(null);
    setError("");
    setSource(null);
    const r = await api<{ messages: Message[] }>(`/chat/conversations/${id}`).catch(onAuthError);
    if (r) {
      setConversationId(id);
      setMessages(r.messages);
    }
  }

  function newChat() {
    setConversationId(null);
    setMessages([]);
    setError("");
    setSource(null);
    setPanel(null);
  }

  async function send(question: string) {
    setError("");
    setPending(true);
    setPanel(null);
    const temp: Message = { id: `temp-${Date.now()}`, role: "user", content: question, status: null, citations: [], createdAt: "" };
    setMessages((m) => [...m, temp]);
    setDraft("");
    try {
      const r = await api<{ conversationId: string; messages: Message[] }>("/chat/ask", {
        method: "POST",
        body: JSON.stringify({ question, conversationId: conversationId ?? undefined, documentIds: scope.length ? scope : undefined }),
      });
      setConversationId(r.conversationId);
      setMessages((m) => [...m.filter((x) => x.id !== temp.id), ...r.messages]);
      refreshConversations();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return router.replace("/login");
      setMessages((m) => m.filter((x) => x.id !== temp.id));
      setDraft(question);
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  async function deleteConversation(id: string) {
    if (!confirm("Delete this conversation?")) return;
    await api(`/chat/conversations/${id}`, { method: "DELETE" });
    if (id === conversationId) newChat();
    refreshConversations();
  }

  async function refreshAfterDocChange() {
    await refreshDocs();
    // A deleted or replaced document scrubs answers that quoted it; reload the open conversation.
    if (conversationId) {
      const r = await api<{ messages: Message[] }>(`/chat/conversations/${conversationId}`).catch(() => null);
      if (r) setMessages(r.messages);
    }
    setSource(null);
  }

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  async function deleteAccount() {
    if (!confirm("Delete your account?\n\nAll your documents, conversations and everything derived from them will be permanently removed.")) return;
    await api("/auth/account", { method: "DELETE" });
    router.replace("/signup");
  }

  if (!user) return <div className="flex h-full items-center justify-center text-slate-500">Loading…</div>;

  const sidebar = (
    <aside className="flex h-full w-full flex-col bg-slate-900 text-slate-100">
      <div className="flex items-center gap-2 px-4 py-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500 font-bold">D</div>
        <span className="font-semibold">DocChat</span>
      </div>
      <div className="px-3">
        <button onClick={newChat} className="w-full rounded-lg border border-slate-700 px-3 py-2 text-left text-sm hover:bg-slate-800">
          + New chat
        </button>
      </div>
      <nav className="mt-3 flex-1 overflow-y-auto px-3">
        {conversations.length > 0 && <p className="px-2 pb-1 text-[11px] uppercase tracking-wide text-slate-500">Recent</p>}
        {conversations.map((c) => (
          <div key={c.id} className={`group flex items-center rounded-lg ${c.id === conversationId ? "bg-slate-800" : "hover:bg-slate-800/60"}`}>
            <button onClick={() => openConversation(c.id)} className="min-w-0 flex-1 truncate px-2 py-2 text-left text-sm">
              {c.title}
            </button>
            <button
              onClick={() => deleteConversation(c.id)}
              aria-label="Delete conversation"
              className="px-2 text-slate-500 opacity-0 hover:text-red-400 group-hover:opacity-100"
            >
              ×
            </button>
          </div>
        ))}
      </nav>
      <div className="border-t border-slate-800 px-4 py-3 text-sm">
        <p className="truncate text-slate-400" title={user.email}>{user.email}</p>
        <div className="mt-1 flex gap-3 text-xs">
          <button onClick={logout} className="text-slate-300 hover:text-white">Log out</button>
          <button onClick={deleteAccount} className="text-slate-500 hover:text-red-400">Delete account</button>
        </div>
      </div>
    </aside>
  );

  const right = source ? (
    <SourceView citation={source} onClose={() => setSource(null)} />
  ) : (
    <DocumentsPanel docs={docs} refresh={refreshAfterDocChange} onAsk={send} />
  );

  return (
    <div className="flex h-full overflow-hidden">
      <div className="hidden w-64 shrink-0 md:block">{sidebar}</div>

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2 lg:hidden">
          <button onClick={() => setPanel("chats")} className="text-sm text-slate-700 md:invisible">☰ Chats</button>
          <button onClick={() => setPanel("docs")} className="text-sm text-slate-700">Documents ({docs.length})</button>
        </div>
        <Chat
          messages={messages}
          docs={docs}
          pending={pending}
          error={error}
          draft={draft}
          setDraft={setDraft}
          scope={scope}
          setScope={setScope}
          onSend={send}
          onCite={(c) => { setSource(c); setPanel("docs"); }}
        />
      </main>

      <div className="hidden w-96 shrink-0 border-l border-slate-200 bg-white lg:block">{right}</div>

      {panel && (
        <div className="fixed inset-0 z-20 flex lg:hidden" onClick={() => setPanel(null)}>
          <div className="absolute inset-0 bg-black/30" />
          <div
            className={`relative h-full w-[85%] max-w-sm bg-white shadow-xl ${panel === "docs" ? "ml-auto" : ""}`}
            onClick={(e) => e.stopPropagation()}
          >
            {panel === "chats" ? sidebar : right}
          </div>
        </div>
      )}
    </div>
  );
}
