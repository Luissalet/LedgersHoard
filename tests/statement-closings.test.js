import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";

test("a saved closing keeps its address and shows the updated difference after a movement changes", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example cash", currency: "GBP", opening_balance: 10000 });
  const input = { account_id: account.id, at: "2026-03-31", statement_balance: "93" };
  const path = "/api/statement-closings";
  const saved = await server.call("POST", path, input);
  assert.equal(saved.status, 201);
  assert.equal(saved.body.saved_difference_cents, -700);
  assert.equal(saved.body.uri, `hoard://ledger/statement-close/${saved.body.id}`);
  const same = await server.call("POST", path, { ...input, statement_balance: "92" });
  assert.equal(same.body.id, saved.body.id);
  await server.call("POST", "/api/entries", { date: "2026-03-15", amount_cents: -800, account_id: account.id });
  const result = await server.agent("statement_closings", { id: saved.body.id });
  assert.equal(result.status, 200);
  assert.equal(result.body.saved_difference_cents, -800);
  assert.equal(result.body.comparison.difference_cents, 0);
  assert.equal((await server.call("GET", path)).body.closings.length, 1);
});
