# AI setup

## Tools
- **Claude Code** (cloud session) wrote the code, the tests and the docs, and drove a headless browser to click through the app.
- `CLAUDE.md` in the repo root holds the standing rules the assistant had to follow.

## Main prompts
1. The full assignment brief, plus: *"Build the first version you'd actually ship. TypeScript, Next.js + Tailwind, Express. Treat each early-user quote as a requirement and show in the README how each one is handled."*
2. *"Design the answer path so that a wrong answer is less likely than no answer: the model must quote its sources, and the server must check the quotes."*
3. *"Write tests that prove privacy between two users, that only the newest version is used, and that delete really removes everything, including chat answers that quoted the document."*
4. *"Run the whole app, sign up in a real browser, upload the sample PDFs and ask a question. Fix whatever breaks."*

## Where the AI was wrong, and how it was caught

**PDF tables lost their columns.** The AI wrote a position-aware PDF extractor. It measured the horizontal gap between text fragments and inserted `|` between cells when the gap was wide. The unit test passed, because it used hand-written fragment positions.

The integration test was different: it generated a real PDF with a table (with `pdf-lib`), uploaded it and asserted that the passage contained `South | $98,250 | $101,000`. That test failed. The stored text was `South $98,250 $101,000`, with the columns gone.

Dumping pdfjs's raw output showed why: **pdfjs inserts synthetic whitespace items that span the gap between cells**, so the code never saw a gap. The extractor also put a paragraph break between table rows spaced 20pt apart, which split one table into many tiny blocks. Fix: ignore whitespace-only fragments when measuring gaps, and never insert paragraph breaks between two table rows. The real-PDF test now guards against this.

Lesson: the AI's assumptions about a library's output were plausible and wrong. Only a test using *real library output* caught it.

**Second, smaller one:** the browser test found that the first question in a new chat failed with "expected string, received null". The frontend sent `conversationId: null`, and the backend schema only accepted a string or a missing field. Both sides passed their own type checks. Only an end-to-end run caught it. A regression test was added.

**Third: outdated knowledge.** The AI's first version called `gemini-2.5-flash` through Google's native endpoint. A live check showed the model was retired for new users, and that the key format worked most simply as a Bearer token on Gemini's OpenAI-compatible endpoint. Testing against the real API, rather than trusting the AI's memory of it, caught both. The default is now `gemini-flash-lite-latest`, an alias that tracks the current model. It was chosen because the free tier allowed only 20 requests a day on the larger model.
