// What Ledger gives to and takes from the other apps of the family.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bootServer } from "./helpers.js";
import { readDeclaration, checkTools } from "../server/hoard-commons/materials.js";
import { TOOLS } from "../server/agent-tools.js";

const BILL = { merchant: "Luz del Llano", amount: 83.12, currency: "EUR", date: "2026-12-02", due: "2026-12-28", concept: "Factura de noviembre", ref: "LL-1187", kind: "bill",
  document: { uri: "hoard://kafka/document/d_1", title: "Factura de la luz" } };

async function setup() {
  const s = await bootServer();
  const get = async (path) => { const r = await fetch(`${s.base}${path}`, { headers: { authorization: `Bearer ${s.token}` } }); return { status: r.status, ...(await r.json()) }; };
  const run = async (name, args) => { const r = await s.agent(name, args); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  return { ...s, get, run };
}

test("the manifest declares what the app has and tools that exist", () => {
  const declared = readDeclaration(JSON.parse(fs.readFileSync(new URL("../faustus-plugin.json", import.meta.url), "utf8")));
  assert.deepEqual([declared.errors, declared.warnings], [[], []]);
  assert.deepEqual(checkTools(declared, TOOLS.map((t) => ({ name: t.name }))), []);
});

test("a bill is recorded once and linked to its paper", async (t) => {
  const s = await setup(); t.after(s.stop);
  await s.run("upsert_account", { name: "Banco" });
  const made = await s.run("expense_record", { expense: BILL });
  assert.equal(made.action, "created");
  assert.equal(made.entry.amount_cents, -8312);
  assert.equal(made.entry.date, "2026-12-28");
  assert.equal(made.entry.docs[0].ref, BILL.document.uri);
  assert.equal((await s.run("expense_record", { expense: BILL })).action, "already");
});

test("what the bank already brought is linked, on the account it came to", async (t) => {
  const s = await setup(); t.after(s.stop);
  await s.run("upsert_account", { name: "Banco" });
  await s.run("upsert_account", { name: "Tarjeta", type: "card" });
  const { entry } = await s.run("add_entry", { amount: "83,12", kind: "expense", account: "Tarjeta", counterparty: "LUZ DEL LLANO", date: "2026-12-27" });
  const linked = await s.run("expense_record", { expense: BILL });
  assert.deepEqual([linked.action, linked.tx_id], ["linked", entry.id]);
  const next = await s.run("expense_record", { expense: { ...BILL, amount: 70, date: "2027-01-02", due: null, document: null, merchant: "Luz del Llano" } });
  assert.equal(next.entry.account_name, "Tarjeta");                      // where that merchant is paid from
  const unknown = await s.agent("expense_record", { expense: { merchant: "Nueva", amount: 5, date: "2027-01-02" } });
  assert.match(JSON.stringify(unknown), /Indica la cuenta/);
});

test("months, movements and accounts are listed, previewed and exported", async (t) => {
  const s = await setup(); t.after(s.stop);
  await s.run("upsert_account", { name: "Banco" });
  await s.run("add_entry", { amount: "42,10", kind: "expense", category: "Comida", counterparty: "Mercado", date: "2026-11-03" });
  const uri = encodeURIComponent("hoard://ledger/month/2026-11");
  const month = (await s.get(`/api/family/things?uri=${uri}`)).things[0];
  assert.equal(month.title, "Noviembre de 2026");
  assert.equal((await s.get(`/api/family/things/preview?uri=${uri}`)).blocks[0].rows[0][0], "Comida");
  const told = await s.get(`/api/family/material?uri=${uri}&type=text/markdown`);
  assert.equal(told.status, 200, JSON.stringify(told));
  assert.match(told.text, /\| Comida \| 42,10/);
  const tx = (await s.get("/api/family/things?kind=tx&q=mercado")).things[0];
  const gives = (await s.get(`/api/family/material?uri=${encodeURIComponent(tx.uri)}`)).json;
  assert.deepEqual([gives.merchant, gives.amount, gives.kind], ["Mercado", 42.1, "expense"]);
});
