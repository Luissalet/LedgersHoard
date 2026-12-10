import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";

test("statement comparison uses the inclusive closing date and links to the account and period", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example checking", currency: "GBP", opening_balance: 10000 });
  for (const date of ["2026-03-31", "2026-04-01"]) {
    const entry = await server.call("POST", "/api/entries", { date, amount_cents: -1500, account_id: account.id });
    assert.equal(entry.status, 201);
    assert.equal((await server.call("POST", `/api/entries/${entry.body.id}/docs`, { doc_ref: `hoard://kafka/document/${date}#page:3` })).status, 201);
  }
  const input = { account_id: account.id, at: "2026-03-31", statement_balance: "83" };
  const { status, body } = await server.call("POST", "/api/accounts/compare-statement", input);
  assert.equal(status, 200);
  assert.equal(body.currency, "GBP");
  assert.equal(body.recorded_cents, 8500);
  assert.equal(body.difference_cents, -200);
  assert.equal(body.matches, false);
  assert.equal(body.evidence.length, 1);
  assert.equal(body.evidence[0].docs[0].ref, "hoard://kafka/document/2026-03-31#page:3");
  assert.equal(body.movements_path, `/#/movimientos?account=${account.id}&from=2026-03-01&to=2026-03-31`);
  assert.equal((await server.agent("compare_statement_balance", { ...input, statement_balance: "85" })).status, 200);
});
