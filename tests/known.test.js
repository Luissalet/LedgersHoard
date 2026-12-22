// A ledger that only knows the spending a mail tells: it does not say how much is missing, it says what it knows and asks for the rest.
import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { addDays, addMonths, monthRange, thisMonth, today } from "../server/dates.js";
import { shortfallItems } from "../server/cash.js";

async function onlySpending(t) {
  const s = await bootServer(); t.after(s.stop);
  const run = async (name, args = {}) => { const r = await s.agent(name, args); assert.equal(r.status, 200, `${name} ${JSON.stringify(r.body)}`); return r.body; };
  const card = (await run("upsert_account", { name: "Tarjeta", type: "card" })).account;
  await run("upsert_account", { name: "Efectivo", type: "cash" });
  await run("add_entry", { amount: "-12", date: `${addMonths(thisMonth(), -1)}-23`, account: "Efectivo", counterparty: "Pan" });
  for (let n = 3; n > 0; n--) for (const [d, amount] of [["04", 900], ["19", 700]]) await run("add_entry", { amount: `-${amount}`, date: `${addMonths(thisMonth(), -n)}-${d}`, account: "Tarjeta", counterparty: `Tienda ${n}${d}` });
  await run("add_entry", { amount: "-600", date: `${thisMonth()}-01`, account: "Tarjeta", counterparty: "Tienda" });
  const cash = async () => (await s.call("GET", "/api/cash?days=30&papers=off")).body;
  return { ...s, run, card, cash };
}

test("without a balance nor anything coming in there is no alarm, and what is known is told", async (t) => {
  const s = await onlySpending(t), cash = await s.cash();
  assert.deepEqual([cash.asked.accounts.map((a) => a.name), cash.asked.income], [["Tarjeta"], true]);
  assert.deepEqual([cash.missing_cents, cash.missing, cash.short_from, cash.lowest, cash.start_cents, cash.end_cents, cash.days], [0, null, null, null, null, null, []]);
  assert.equal(cash.told.spent_cents, 60000);
  assert.ok(cash.told.usual_cents >= 0 && cash.told.until === monthRange(thisMonth()).to);
  assert.deepEqual(await shortfallItems(today(), addDays(today(), 30)), [], "nothing for the desk, the morning summary nor the phone");
  const month = await s.run("forecast_month");
  assert.deepEqual([month.projected_end, month.projected_end_cents, month.projected_end_text, month.today_balance_cents], [null, null, null, null]);
  assert.deepEqual((await s.call("GET", "/api/state")).body.asked.accounts.map((a) => a.id), [s.card.id]);
});

test("the balance and the income are given right there, and the forecast comes back", async (t) => {
  const s = await onlySpending(t);
  const first = await s.call("POST", "/api/money/say", { account_id: s.card.id, balance: "1.240,50" });
  assert.deepEqual([first.status, first.body.asked], [200, { accounts: [], income: true }]);
  const between = await s.cash();
  assert.deepEqual([between.start_cents, between.missing_cents, between.end_cents], [124050, 0, null], "with nothing coming in it would only go down");
  assert.equal((await s.run("money_say", { income: "1.900", day: 28 })).asked, null);
  const cash = await s.cash();
  assert.deepEqual([cash.asked, cash.start_cents, cash.days.length], [undefined, 124050, 31]);
  assert.equal(cash.events.filter((e) => e.source === "said:income").length, 1);
  await s.run("money_say", { account: "Tarjeta", balance: "50" });
  await s.run("money_say", { income: 0 });
  const poor = await s.cash();
  assert.ok(poor.missing_cents > 0 && poor.short_from, "a real shortfall is still said");
  assert.equal((await shortfallItems(today(), addDays(today(), 30))).length, 1);
});

test("a ledger that knows its money, a small purse without a balance and an empty one are not asked", async (t) => {
  const s = await bootServer(); t.after(s.stop);
  assert.equal((await s.agent("money_asked")).body.asked, null);
  await s.agent("upsert_account", { name: "Banco", opening_balance: "2000" });
  await s.agent("upsert_account", { name: "Monedero", type: "cash" });
  for (const n of [1, 2]) { await s.agent("add_entry", { amount: "1900", date: `${addMonths(thisMonth(), -n)}-28`, account: "Banco", counterparty: "Estudio Lindar" }); for (const d of ["05", "12"]) await s.agent("add_entry", { amount: "-300", date: `${addMonths(thisMonth(), -n)}-${d}`, account: "Banco", counterparty: "Tienda" }); }
  await s.agent("add_entry", { amount: "-12", date: `${addMonths(thisMonth(), -1)}-08`, account: "Monedero", counterparty: "Pan" });
  assert.equal((await s.agent("money_asked")).body.asked, null);
});
