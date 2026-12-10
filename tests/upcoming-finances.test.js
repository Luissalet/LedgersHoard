import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { addDays, today } from "../server/dates.js";

test("the financial agenda exposes current and upcoming unpaid invoices with direct links in Ledger and the family", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const now = today();
  const bill = (client, due) => server.call("POST", "/api/receivables", {
    client, amount_cents: 15000, currency: "GBP", issued_date: addDays(now, -10), due_date: addDays(now, due),
  });
  const { body: late } = await bill("Example overdue", -2);
  const { body: upcoming } = await bill("Example upcoming", 3);
  const { body: paused } = await bill("Example paused", 4);
  const pause = await server.call("PATCH", `/api/receivables/${paused.id}`, { status: "paused" });
  assert.equal(pause.body.status, "paused");
  await bill("Example outside window", 50);
  const local = await server.call("GET", "/api/agenda/upcoming?language=en");
  assert.equal(local.status, 200);
  assert.deepEqual(local.body.items.map((row) => row.id), [`ledger:receivable:${late.id}`, `ledger:receivable:${upcoming.id}`]);
  assert.equal(local.body.items[0].start, now);
  assert.match(local.body.items[0].title, /Overdue invoice/);
  assert.equal(local.body.items[1].start, addDays(now, 3));
  assert.equal(local.body.items[1].path, `#/cobros?receivable=${upcoming.id}`);
  const family = await server.call("GET", `/api/family/agenda?from=${now}&to=${addDays(now, 14)}`, null, { Authorization: `Bearer ${server.token}` });
  assert.equal(family.status, 200);
  assert.equal(family.body.items[0].url, `hoard://ledger/receivable/${late.id}`);
  assert.equal((await server.agent("upcoming_finances", {})).status, 200);
});
