// A budget whose leftover goes on to the next month, when the category asks for it.
import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { db } from "../server/db.js";
import { summary, budgetStatus } from "../server/reports.js";
import { addMonths, thisMonth } from "../server/dates.js";

test("what is left of a budget goes on; overspending takes nothing from the next month", async (t) => {
  const s = await bootServer(); t.after(s.stop);
  const run = async (name, args = {}) => {
    const r = await fetch(`${s.base}/api/agent/call`, { method: "POST", headers: { "Content-Type": "application/json", authorization: `Bearer ${s.token}` }, body: JSON.stringify({ name, arguments: args }) });
    const body = await r.json(); assert.equal(r.status, 200, `${name}: ${JSON.stringify(body)}`); return body;
  };
  await run("upsert_account", { name: "Banco", opening_balance: "1000" });
  const now = thisMonth(); const back = (n) => addMonths(now, -n);
  const spend = (month, amount) => run("add_entry", { amount: `-${amount}`, date: `${month}-03`, account: "Banco", category: "Ropa", counterparty: "Textil Aurora" });
  const line = (month = now) => summary(month).categories.find((c) => c.name === "Ropa");
  await run("set_budget", { category: "Ropa", amount: "50" });
  await spend(back(3), 20); await spend(back(2), 100); await spend(back(1), 10);
  assert.deepEqual([line().budget, line().carried], [5000, undefined], "every month starts anew unless it is asked for");

  const { category, status } = await run("set_budget", { category: "Ropa", rollover: true });
  assert.deepEqual([category.rollover, category.rollover_from, category.monthly_budget, status.budget], [true, now, 5000, 5000], "from this month on");
  db().prepare("UPDATE categories SET rollover_from = ? WHERE name = 'Ropa'").run(back(3));
  assert.equal(line(back(2)).budget, 8000, "50 of the month and 30 that were left");
  assert.deepEqual([line(back(2)).over, line(back(1)).budget], [true, 5000], "20 over: the next one starts whole");
  assert.deepEqual([line().budget, line().carried, line().remaining], [9000, 4000, 9000]);
  await spend(now, 60);
  assert.deepEqual([line().over, budgetStatus(now).categories.find((c) => c.name === "Ropa").carried], [false, 4000]);

  const id = category.id;
  await s.call("PATCH", `/api/categories/${id}`, { rollover: false });
  assert.deepEqual([line().budget, line().over], [5000, true]);
  await run("upsert_category", { name: "Ropa", color: "#445566" });
  assert.equal((await run("list_categories")).categories.find((c) => c.name === "Ropa").rollover, false, "another change leaves it as it was");
});
