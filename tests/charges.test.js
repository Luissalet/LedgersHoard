import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { receiptFigures } from "../server/charges.js";
import { addMonths, thisMonth } from "../server/dates.js";

test("a receipt's consumption and billing period are read from its text", () => {
  assert.deepEqual(receiptFigures("Periodo del 01/11/2026 al 01/12/2026. Punta 80,5 kWh, valle 120 kWh. Total 1.240,5 kWh"), { usage: { kWh: 1240.5 }, days: 30 });
  assert.deepEqual(receiptFigures("Agua 12 m3"), { usage: { "m³": 12 }, days: null });
});

test("a category is followed for twelve months and a charge is explained from its consumption", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example bank" });
  const { body: category } = await server.call("POST", "/api/categories", { name: "Example energy", kind: "expense" });
  const [m0, m1, m2] = [thisMonth(), addMonths(thisMonth(), -1), addMonths(thisMonth(), -2)];
  const add = async (month, cents, note) => (await server.call("POST", "/api/entries", { account_id: account.id, category_id: category.id,
    date: `${month}-01`, amount_cents: -cents, counterparty: "Example Power", note })).body;
  await add(m2, 3900, "");
  await add(m1, 4000, "Consumo 200 kWh");
  const latest = await add(m0, 5800, "Consumo 250 kWh");
  const trend = (await server.call("GET", `/api/reports/category?category_id=${category.id}`)).body;
  assert.equal(trend.months.length, 12);
  assert.deepEqual(trend.months.slice(-3).map((item) => item.spent_cents), [3900, 4000, 5800]);
  assert.deepEqual([trend.average_cents, trend.highest.month, trend.merchants[0].count], [3950, m0, 3]);
  const why = (await server.agent("explain_charge", { tx_id: latest.id })).body;
  assert.equal(why.difference_cents, 1800);
  const effects = Object.fromEntries(why.reasons.map((reason) => [reason.kind, reason.effect_cents]));
  assert.deepEqual([effects.usage, effects.price], [1000, 800]);
  assert.match(why.verdict, /sube 18,00 €/);
  const same = (await server.agent("explain_charge", { merchant: "Example Power" })).body;
  assert.equal(same.charge.id, latest.id);
});
