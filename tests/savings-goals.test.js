import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { addDays, today } from "../server/dates.js";

test("a savings goal tracks contributions and withdrawals without changing account balances", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const account = await server.call("POST", "/api/accounts", { name: "Example savings", opening_balance: 95000 });
  const goal = await server.call("POST", "/api/savings-goals", { name: "Example goal", target: "900", currency: "EUR", due_date: addDays(today(), 62) });
  assert.equal(goal.status, 201);
  assert.equal(goal.body.remaining_cents, 90000);
  assert.ok(goal.body.monthly_cents > 0);
  const path = `/api/savings-goals/${goal.body.id}`;
  assert.equal((await server.call("POST", path + "/contributions", { amount: "250,20" })).status, 201);
  const withdrawal = await server.agent("savings_goal_contribute", { id: goal.body.id, amount: "-50,20", note: "Example" });
  assert.equal(withdrawal.status, 200);
  const updated = await server.call("PATCH", path, { target: "800", due_date: null });
  assert.equal(updated.body.saved_cents, 20000);
  assert.equal(updated.body.remaining_cents, 60000);
  assert.equal(updated.body.monthly_cents, null);
  assert.equal(updated.body.contributions.length, 2);
  assert.equal((await server.call("PATCH", path, { archived: true })).body.archived, true);
  assert.equal((await server.call("GET", "/api/accounts")).body.find(({ id }) => id === account.body.id).balance, 95000);
});
