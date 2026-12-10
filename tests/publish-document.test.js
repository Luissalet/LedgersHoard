import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { bootServer } from "./helpers.js";

test("publishing a supporting document sends stable addresses to the family and central memory", async (t) => {
  const previous = process.env.HOARD_HUB_URL;
  const calls = [];
  const hub = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (body) calls.push({ path: req.url, body: JSON.parse(body) });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: true, result: { ok: true } }));
  });
  await new Promise((resolve) => hub.listen(0, "localhost", resolve));
  process.env.HOARD_HUB_URL = `http://localhost:${hub.address().port}`;
  t.after(async () => {
    if (previous === undefined) delete process.env.HOARD_HUB_URL;
    else process.env.HOARD_HUB_URL = previous;
    await new Promise((resolve) => hub.close(resolve));
  });
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example cash" });
  const { body: movement } = await server.call("POST", "/api/entries", { account_id: account.id, amount_cents: -725, note: "Example private note" });
  const doc = "hoard://kafka/document/example";
  const path = `/api/entries/${movement.id}/docs`;
  assert.equal((await server.call("POST", path, { doc_ref: doc, label: "Example label" })).status, 201);
  const first = await server.call("POST", path + "/publish", { doc_ref: doc });
  const second = await server.agent("publish_movement_document", { tx_id: movement.id, doc_ref: doc });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { linked: true, memory: "published", movement: `hoard://ledger/tx/${movement.id}`, document: doc });
  assert.equal(second.status, 200);
  const refs = calls.filter((call) => call.path === "/api/refs");
  assert.equal(refs.length, 2);
  assert.deepEqual(refs.map(({ body }) => [body.from, body.to, body.rel]), Array(2).fill([first.body.movement, doc, "purchase"]));
  const memory = calls.filter(({ body }) => body.tool === "mopple_relate");
  assert.equal(memory.length, 2);
  assert.deepEqual(memory[0].body.arguments, memory[1].body.arguments);
  assert.deepEqual(Object.keys(memory[0].body.arguments).sort(), ["a", "b", "idempotency_key", "rel"]);
});
