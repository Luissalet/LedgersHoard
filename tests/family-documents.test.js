import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { bootServer } from "./helpers.js";

test("document search uses explicit words and returns distinct document addresses for linking", async (t) => {
  const previous = process.env.HOARD_HUB_URL;
  const calls = [];
  const uri = "hoard://kafka/document/example";
  const hub = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({ path: req.url, body: JSON.parse(body) });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: true, result: { hits: [
      { uri, title: "Example receipt", text: "Example extract" },
      { uri, title: "Alternate extract" },
      { uri: "hoard://links/link/sample", title: "Example link" },
    ] } }));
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
  const input = { query: "example receipt" };
  const results = await server.call("POST", "/api/family/documents/search", input);
  assert.equal(results.status, 200);
  assert.deepEqual(results.body, { items: [{ uri, app: "kafka", title: "Example receipt" }], cached: false });
  assert.equal((await server.agent("find_family_documents", input)).status, 200);
  assert.equal(calls[0].path, "/api/apps/mopple/call");
  assert.equal(calls[0].body.tool, "mopple_recall");
  assert.equal(calls[0].body.arguments.query, input.query);
  assert.deepEqual(calls[0].body.arguments.kinds, ["document"]);
});
