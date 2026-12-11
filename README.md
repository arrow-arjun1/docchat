# DocChat: chat with your documents

Sign up, upload your PDFs, Word files, text, Markdown or CSV, and ask questions in plain language. Every answer links to the exact passage it came from. If the documents don't contain the answer, DocChat says so instead of guessing.

Built for the ViralLens take-home: TypeScript throughout, with a Next.js + Tailwind frontend and an Express backend.

---

## How to run it

**You need:** Node.js 22.13 or newer, and a free Google Gemini API key from https://aistudio.google.com/apikey.

```bash
git clone <this repo> && cd docchat
cp .env.example .env        # then paste your GEMINI_API_KEY and a JWT_SECRET into .env
npm install && npm start    # builds and starts everything
```

Open http://localhost:3000, create an account and upload a document. The `samples/` folder has test files: a handbook PDF with a table, a newer version of it, a two-page price list, and a vendor agreement that contains a prompt-injection attempt.

| Command | What it does |
|---|---|
| `npm start` | Production build, then runs API (port 4000) and web (port 3000) |
| `npm run dev` | Same with hot reload |
| `npm test` | 24 backend tests (offline, no API key needed) |
| `LLM_PROVIDER=fake npm start` | Runs with no API key; answers are crude sentence matching, but you can click through everything |

No database server is needed: data lives in one SQLite file in `data/`.

**Free-tier note:** Google's free Gemini tier has daily request limits. If they are reached, the app says so clearly; a key with billing enabled removes the limit.

### Deploying (Render)

`render.yaml` defines one free web service: Render builds with `npm ci && npm run build` and runs `npm run serve`. Next.js listens on Render's `PORT`, and the API stays on an internal port (`API_PORT`, default 4000). In Render: **New → Blueprint**, pick this repo, paste `GEMINI_API_KEY` when asked (`JWT_SECRET` is generated automatically).
The free plan sleeps when idle (the first request takes ~1 minute) and has no persistent disk, so accounts and documents reset when the service restarts. That's fine for a demo; production needs a persistent disk or Postgres.

---

## How it works

```
Browser ──► Next.js (3000) ──/api/*──► Express (4000) ──► SQLite (users, documents, passages, keyword index, chats)
                                             └──► Gemini (embeddings + answers)
```

**Upload (ingestion)**
1. The file type is checked from its **bytes**, not just its name (`%PDF-`, ZIP header for DOCX).
2. Text is extracted **in memory**. The original file is never written to disk.
   - **PDFs:** text is rebuilt line by line from character positions. Cells on the same line with a wide gap between them become `cell | cell | cell`, so **table rows stay together**. A plain text dump would put each cell on its own line and lose which number belongs to which row.
   - **DOCX:** converted to HTML, and tables become `|` rows. **CSV** becomes `|` rows too.
   - **Scanned PDFs** (no text layer) fail with a clear message. OCR is out of scope (see below).
3. Text is split into ~1,400-character passages. Paragraph and table boundaries are respected, page numbers are kept, and prose passages overlap a little. **When a long table is split, every piece repeats the header row**, so a passage like `South | $98,250` still says which column is which.
4. Each passage is embedded (`gemini-embedding-001`, 768 dimensions) with a small header (document title, page) and is added to a full-text keyword index (SQLite FTS5).
5. A short summary and three suggested questions are generated. This helps with documents "written by other people". The text is also scanned for prompt-injection phrases, and the user sees a warning when it finds any.

Processing runs in the background. The UI shows *Processing → Ready / Failed* and polls.

**Asking (retrieval and answering)**
1. A follow-up question ("what about sick leave?") is rewritten into a standalone question, using the chat history.
2. **Hybrid search**, restricted in SQL to *this user's* documents, *current version only*, *status ready*:
   - semantic: cosine similarity between embeddings
   - keyword: BM25 over FTS5. This catches exact figures, codes and names that embeddings blur.
   - merged with reciprocal-rank fusion. The top 8 passages are sent to the model.
3. The model (`gemini-flash-lite-latest`, temperature 0) must return JSON: `answered` or `not_found`, an answer with `[n]` markers, and **for each cited source, a quote copied word for word**.
4. **Verification:** the server checks that each quote really appears in the passage it cites. The check ignores case and punctuation and allows `...` gaps.
   - A citation whose quote isn't found is dropped, and so is any sentence that relied only on it.
   - If *no* citation verifies, the answer is **not shown**. The user gets "I couldn't verify an answer" plus the closest passages to read themselves.
   - If the model says `not_found`, the user is told so and sees the closest passages.
5. The UI marks each answer *Verified*, *Not found* or *Couldn't verify*. Clicking a citation opens the passage with the quote highlighted, plus the document version and page.

---

## How each user concern is handled

| What users said | What DocChat does |
|---|---|
| "A wrong answer is worse than no answer, and I need to see where each answer came from." | Answers come only from retrieved passages. Every citation's quote is **verified against the source text by code, not by the model**. Unverifiable answers are withheld. Citations open the exact passage with the quote highlighted. |
| "My documents are private." | Every query is scoped by `user_id` in SQL, in the one retrieval function. Sessions are httpOnly cookies. Tests check that user B can't list, read, delete, replace, retrieve from or open chats about user A's documents, even when passing A's document ID directly. |
| "I upload newer versions. Answers can't come from the old one." | Uploading a file with the same name, or using **Upload new version**, makes a new version. The old version's passages are **deleted at the moment of upload**, before the new one is processed, and chat answers that quoted the old version are removed. Citations show the version number. |
| "Long PDFs full of tables." | Position-aware PDF extraction keeps rows intact. Table splits repeat the header row. Keyword search finds exact numbers. Page numbers appear in citations. |
| "Written by other people, I don't know what's in them." | An auto-summary and suggested questions on upload. Document text is treated as untrusted: it's fenced in the prompt, the model is told never to follow instructions inside it, and the user sees a warning if the text looks like it targets an AI. The quote check also limits what an injection can make the model claim. |
| "When I delete something, I expect it to be gone." | Deleting removes the passages, keyword-index entries, version history and **chat answers that quoted the document**. SQLite `secure_delete` and FTS5 `secure-delete` overwrite the freed space. Files are never stored. **Delete account** removes everything. |

---

## Decisions and trade-offs

- **Verify quotes in code instead of trusting the model.** This is the decision I'd defend hardest. LLMs cite confidently and wrongly. Checking that a quoted phrase literally exists in the cited passage is cheap and deterministic, and it turns "trust me" into "here is the line". The cost: some correct but paraphrased answers get withheld. For people making real decisions, a withheld answer with the passages shown beats a confident wrong one.
- **SQLite + brute-force vector search instead of Postgres/pgvector or a vector DB.** One file, no extra server, and setup is one command. Each user's search only scans their own passages, so brute force is fast up to tens of thousands of passages per user (a few ms). Moving to pgvector is a contained change in `retrieval.ts`.
- **Hybrid (semantic + keyword) retrieval.** Embeddings alone miss exact tokens like "$101,000", "Clause 14.2" or SKU codes, which matter most in tables and contracts.
- **Delete the old version immediately on re-upload.** Between upload and "ready", that document can't be searched at all. A short gap is better than a stale answer.
- **Never store original files.** Less to leak and less to delete. The trade-off: no "view the original PDF page" yet, and an upload interrupted by a restart must be redone.
- **Non-streaming answers.** Verification needs the whole answer before showing it, and streaming then retracting would be worse than waiting 2–5 seconds.
- **Gemini.** It has a free tier, so evaluators can run this without paying, and it provides both embeddings and chat. The provider sits behind an interface (`src/llm/provider.ts`), and a deterministic offline provider runs the tests.
- **Same-origin API via Next.js rewrites.** The browser only talks to Next.js, so the session cookie is `httpOnly; SameSite=Lax` with no CORS setup, and the API port need not be public.

## What I chose not to build (and why)

- **OCR for scanned PDFs.** Doing it well means Tesseract or a cloud OCR service plus layout handling, which is a project in itself. Scanned PDFs fail clearly instead of silently giving empty answers.
- **A side-by-side PDF viewer.** Showing the cited passage, page and version covers "where did this come from" without storing files.
- **Email verification and password reset.** These need an email provider. Accounts are protected by bcrypt and rate-limited login.
- **Sharing documents between users or teams.** Privacy-by-default was the explicit ask. Sharing would need a real permission model.
- **Keeping old versions searchable** (e.g. "what did v1 say?"). Users said old answers are a problem, so only version metadata is kept.
- **Images and charts inside PDFs.** Only the text layer is read.
- **Legacy `.doc`, `.xlsx` and `.pptx`.** Each needs its own parser. The common formats cover the stated use cases.

## Biggest risks

1. **Data sent to a third-party AI.** Passages and questions go to Google's Gemini API. On the **free tier, Google may use that data to improve its products**, which conflicts with "my documents are private". Before real users: switch to a paid tier with no-training terms, or run a self-hosted model. This is the most important item to fix before launch.
2. **Retrieval misses.** If the right passage isn't in the top 8, the honest outcome is "not found", but the answer exists. Complex PDFs make this more likely: multi-column layouts, merged table cells, tables spanning pages. Next steps: a reranker, and evaluation on real customer documents.
3. **Verification proves the quote exists, not that the conclusion is right.** The model could quote a real line and still draw the wrong conclusion from it (e.g. a different table row). Highlighting the quote lets the user check, but it isn't a guarantee.
4. **Prompt injection** can't be fully prevented. It's limited by fencing, instructions and the quote check, and flagged to the user.
5. **Scale and operations.** In-process job queue, single SQLite file, a brute-force scan per query. Fine for a first version, but this needs a real queue, Postgres/pgvector and backups to grow. There is no malware scanning of uploads, though files are parsed in memory and never served back.

---

## Project layout

```
backend/src/
  ingest/extract.ts    PDF (position-aware tables), DOCX, CSV, TXT extraction + file-type sniffing
  ingest/chunk.ts      table-aware chunking with header repetition and page tracking
  ingest/pipeline.ts   background ingestion queue, embeddings, summary, injection scan
  retrieval.ts         hybrid search (vector + BM25 + RRF), scoped per user and current version
  answer.ts            prompt, JSON output, quote verification, renumbering
  routes/              documents (upload, version, delete), chat
  auth.ts              signup/login, bcrypt, JWT httpOnly cookie, account deletion
backend/test/          unit + API tests (privacy, versions, deletion, PDFs, injection)
frontend/app, components/   Next.js UI: login, chat, documents panel, source viewer
samples/               test documents (fictional company)
CLAUDE.md, AI_SETUP.md AI setup
```
