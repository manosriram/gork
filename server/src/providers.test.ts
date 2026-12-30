import { expect, test } from "bun:test";
import { openDb } from "./db";
import { clearModelCache, listModels, provider } from "./providers";

test("a saved model list answers at once; the refresh runs in the background", async () => {
  const db = openDb(":memory:", { starters: true });
  db.setSetting("models:opencode-go", JSON.stringify([{ id: "old", name: "Old", api: "chat" }]));
  let hits = 0;
  const srv = Bun.serve({
    port: 0,
    fetch: async () => {
      hits++;
      await Bun.sleep(300);
      return Response.json({ data: [{ id: "new", name: "New", type: "chat", capabilities: { tools: { supported: true } }, api: { "chat-completions": {} } }] });
    },
  });
  process.env.GORK_MODELS_URL = srv.url.href;
  try {
    clearModelCache();
    const t = performance.now();
    expect((await listModels(db, provider(null)))[0].id).toBe("old");
    expect(performance.now() - t).toBeLessThan(100); // didn't wait for the slow list
    await Bun.sleep(400);
    expect((await listModels(db, provider(null)))[0].id).toBe("new");
    expect(hits).toBe(1);
  } finally {
    srv.stop(true);
    delete process.env.GORK_MODELS_URL;
    clearModelCache();
  }
});
