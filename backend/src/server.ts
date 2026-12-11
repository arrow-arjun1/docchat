import { createApp } from "./app.js";
import { config } from "./config.js";
import { openDb } from "./db.js";
import { createProvider } from "./llm/index.js";

const db = openDb();
const llm = createProvider();
const { app } = createApp(db, llm);

app.listen(config.port, () => {
  console.log(`[api] listening on http://localhost:${config.port} (AI provider: ${llm.name})`);
});
