import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";

test("statement batch detail retains exact added and matched movements after a retry", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example bank" });
  const date = "2026-10-10";
  const { body: existing } = await server.call("POST", "/api/entries", {
    account_id: account.id, date, amount_cents: -2100, counterparty: "Example library",
  });
  const payload = {
    account_id: account.id, filename: "example.csv",
    csv: `Fecha;Concepto;Importe\n${date};Example library;-21,00\n${date};Example paper;-13,20\n`,
  };
  const { body: batch } = await server.call("POST", "/api/imports/commit", payload);
  assert.equal(batch.rows_added, 1);
  assert.equal(batch.matched_manual, 1);
  await server.call("POST", "/api/imports/commit", payload);
  const detail = await server.agent("import_movements", { id: batch.id });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.batch.uri, "hoard://ledger/import/" + batch.id);
  assert.deepEqual(detail.body.movements.map((row) => [row.outcome, row.uri]),
    [["manual", "hoard://ledger/tx/" + existing.id], ["added", "hoard://ledger/tx/" + batch.entries[0].id]]);
  assert.equal((await server.call("GET", "/api/entries")).body.total, 2);
});

test("an imported statement supplies the account and period for the native balance comparison", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example bank", opening_balance: 10000 });
  const { body: batch } = await server.call("POST", "/api/imports/commit", {
    account_id: account.id, csv: "Fecha;Concepto;Importe\n2026-10-10;Example paper;-13,20\n2026-10-13;Example books;-21,00\n",
  });
  const result = await server.agent("import_movements", { id: batch.id });
  assert.equal(result.status, 200);
  const statement = result.body.statement;
  assert.equal(statement.account_id, account.id);
  assert.equal(statement.from, "2026-10-10");
  assert.equal(statement.at, "2026-10-13");
  const compared = await server.call("POST", "/api/accounts/compare-statement", { ...statement, statement_balance: "65,80" });
  assert.equal(compared.status, 200);
  assert.equal(compared.body.matches, true);
});

test("movement detail and the agent link back to its imported statement", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example bank" });
  const { body: batch } = await server.call("POST", "/api/imports/commit", {
    account_id: account.id, csv: "Fecha;Concepto;Importe\n2026-10-10;Example paper;-13,20\n",
  });
  const id = batch.entries[0].id;
  const { body: movement } = await server.call("GET", "/api/entries/" + id);
  const fromAgent = await server.agent("movement_imports", { entry_id: id });
  assert.equal(fromAgent.status, 200);
  assert.deepEqual(fromAgent.body.imports, movement.imports);
  assert.deepEqual(movement.imports.map((batch) => batch.uri), ["hoard://ledger/import/" + batch.id]);
});
