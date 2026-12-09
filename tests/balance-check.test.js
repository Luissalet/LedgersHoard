import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";

test("statement comparison uses the inclusive closing date and links to the account and period", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example checking", currency: "GBP", opening_balance: 10000 });
  for (const date of ["2026-03-31", "2026-04-01"]) {
    assert.equal((await server.call("POST", "/api/entries", { date, amount_cents: -1500, account_id: account.id })).status, 201);
  }
  const input = { account_id: account.id, at: "2026-03-31", statement_balance: "83" };
  const { status, body } = await server.call("POST", "/api/accounts/compare-statement", input);
  assert.equal(status, 200);
  assert.equal(body.currency, "GBP");
  assert.equal(body.recorded_cents, 8500);
  assert.equal(body.difference_cents, -200);
  assert.equal(body.matches, false);
  assert.equal(body.movements_path, `/#/movimientos?account=${account.id}&from=2026-03-01&to=2026-03-31`);
  assert.equal((await server.agent("compare_statement_balance", { ...input, statement_balance: "85" })).status, 200);
});
