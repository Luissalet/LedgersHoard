import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server/app.js";
import { close } from "../server/db.js";

test("link health works through the agent routes on an empty profile", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-link-"));
  const { app, token } = createApp({ dataDir, serveStatic: false, startScheduler: false });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  let budgetTimers = 0;
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (callback, delay, ...args) => {
    if (delay === 800) {
      budgetTimers++;
      return schedule(() => {}, delay);
    }
    return schedule(callback, delay, ...args);
  });
  const catalogue = await (await fetch(base + "/api/agent/tools")).json();
  const probe = catalogue.tools.find(row => row.name === "ledger_link_health");
  assert.equal(probe.annotations.readOnlyHint, true);
  assert.deepEqual(probe.inputSchema.required ?? [], []);
  const body = JSON.stringify({ name: probe.name, arguments: {} });
  const headers = { "content-type": "application/json" };
  assert.equal((await fetch(base + "/api/agent/call", { method: "POST", headers, body })).status, 401);
  const auth = { ...headers, authorization: "Bearer " + token };
  const counts = [];
  for (const route of ["/api/agent/call", "/api/agent/call/", "/api/agent/CALL", "/api/agent/CALL/"]) {
    const before = budgetTimers;
    const result = await fetch(base + route, { method: "POST", headers: auth, body });
    assert.equal(result.status, 200, route);
    assert.deepEqual(await result.json(), { ok: true, app: "ledger", status: "ready" });
    counts.push(budgetTimers - before);
  }
  assert.deepEqual(counts, [0, 0, 0, 0]);

  const ordinary = await fetch(base + "/api/agent/CALL/", {
    method: "POST", headers: auth, body: JSON.stringify({ name: "list_accounts", arguments: {} }),
  });
  assert.equal(ordinary.status, 200);
  await ordinary.json();
  assert.equal(budgetTimers, 1);
});
