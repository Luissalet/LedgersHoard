// The cash line: what is known to come, day by day, with the papers of Kafka in the place of the estimates they settle.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { cashLine, closePaper, updateCashSettings } from "../server/cash.js";
import { setFamilyApi } from "../server/family.js";

const TODAY = "2026-12-22";
afterEach(() => setFamilyApi(null));

async function setup(t, papers = null) {
  const s = await bootServer(); t.after(s.stop);
  const calls = [];
  setFamilyApi({ call: async (app, tool, args) => { calls.push([app, tool, args]); return papers ? { ok: true, result: tool === "deadlines_list" ? { deadlines: papers } : { ok: true } } : { ok: false, error: "hub away" }; } });
  const run = async (name, args = {}) => { const r = await s.agent(name, args); assert.equal(r.status, 200, `${name} ${JSON.stringify(r.body)}`); return r.body; };
  const bank = (await run("upsert_account", { name: "Banco", opening_balance: "1000" })).account, savings = (await run("upsert_account", { name: "Ahorro", type: "savings", opening_balance: "5000" })).account;
  const line = (input = {}) => cashLine({ days: 60, ...input }, { today: TODAY });
  const at = (cash, date) => cash.days.find((d) => d.date === date).cents;
  return { ...s, run, bank, savings, line, at, calls };
}
const power = async (s) => { for (const [m, a] of [["09", "61,00"], ["10", "66,00"], ["11", "84,00"], ["12", "70,00"]]) await s.run("add_entry", { amount: `-${a}`, date: `2026-${m}-09`, account: "Banco", counterparty: "Luz del Llano" }); };

test("the line starts from the money at hand and moves on the day of each charge", async (t) => {
  const s = await setup(t);
  await s.run("subscription_create", { merchant: "Cinemar", amount: "15", next_charge_date: "2027-01-03" });
  await s.run("receivable_add", { client: "Editorial Cárabo", amount: "680", issued_date: "2026-12-01", due_date: "2027-01-10" });
  updateCashSettings({ daily: false });
  const cash = await s.line();
  assert.equal(cash.start_cents, 100000, "savings are not at hand");
  assert.deepEqual([s.at(cash, "2027-01-02"), s.at(cash, "2027-01-03"), s.at(cash, "2027-01-10"), s.at(cash, "2027-02-03")], [100000, 98500, 166500, 165000]);
  assert.deepEqual([cash.lowest.date, cash.short_from, cash.missing_cents], ["2027-01-03", null, 0]);
  assert.equal(cash.papers.ok, false, "without Kafka the line is still there");
});

test("a paper takes the place of the estimate of the same charge, and only that", async (t) => {
  const papers = [
    { id: "dl_luz", kind: "payment", title: "Pago de Luz del Llano Energía", date: "2027-01-05", amount: 118.4, doc_id: "d_luz", document: { issuer: "Luz del Llano Energía S.A." } },
    { id: "dl_multa", kind: "fine_discount", title: "Pronto pago", date: "2027-01-04", amount: 45, doc_id: "d_multa", document: { issuer: "Ayuntamiento de Valmora" } },
    { id: "dl_baja", kind: "cancel_by", title: "Último día para cancelar", date: "2027-01-20", amount: 312.4, document: { issuer: "Mutua Alborada" } },
  ];
  const s = await setup(t, papers);
  await power(s);
  updateCashSettings({ daily: false });
  const cash = await s.line();
  assert.deepEqual(cash.events.map((e) => [e.date, e.kind, e.amount_cents]), [["2027-01-04", "paper", -4500], ["2027-01-05", "paper", -11840], ["2027-02-09", "recurring", -7000]]);
  assert.equal(cash.events[1].instead_of_cents, -7000);
  assert.equal(cash.events[1].uri, "hoard://kafka/deadline/dl_luz");
  assert.equal(cash.papers.count, 2);
});

test("a charge its paper tells twice counts once", async (t) => {
  const seguro = { doc_id: "d_seg", document: { issuer: "Mutua Alborada" }, amount: 312.4 }; const multa = { doc_id: "d_multa", document: { issuer: "Ayuntamiento de Valmora" } };
  const s = await setup(t, [
    { id: "dl_ren", kind: "renewal", title: "Renovación de Mutua Alborada", date: "2027-02-20", ...seguro }, { id: "dl_pago", kind: "payment", title: "Pago de Mutua Alborada", date: "2027-02-20", ...seguro },
    { id: "dl_pronto", kind: "fine_discount", title: "Pronto pago", date: "2027-01-04", amount: 45, ...multa }, { id: "dl_multa", kind: "payment", title: "Pago de la multa", date: "2027-01-28", amount: 90, ...multa },
    { id: "dl_p1", kind: "payment", title: "Primer plazo", date: "2027-01-15", amount: 60, doc_id: "d_curso", document: { issuer: "Escuela Aldaba" } }, { id: "dl_p2", kind: "payment", title: "Segundo plazo", date: "2027-01-30", amount: 60, doc_id: "d_curso", document: { issuer: "Escuela Aldaba" } },
  ]);
  updateCashSettings({ daily: false });
  assert.deepEqual((await s.line()).events.map((e) => e.source), ["dl_pronto", "dl_p1", "dl_p2", "dl_pago"], "instalments are two charges");
  await s.run("add_entry", { amount: "-45", date: "2026-12-21", account: "Banco", counterparty: "Ayuntamiento de Valmora" });
  const cash = await s.line();
  assert.deepEqual([cash.events.map((e) => e.source), cash.paid_papers.map((p) => p.id)], [["dl_p1", "dl_p2", "dl_pago"], ["dl_pronto"]], "a fine paid with its discount is over");
});

test("a paper already paid is not charged twice: it waits to be closed in Kafka", async (t) => {
  const s = await setup(t, [{ id: "dl_1", kind: "payment", title: "Pago de Clínica dental Aroa", date: "2026-12-28", amount: 125, doc_id: "d_1", document: { issuer: "Clínica dental Aroa" } }]);
  const { entry } = await s.run("add_entry", { amount: "-125", date: "2026-12-20", account: "Banco", counterparty: "Clínica dental Aroa" });
  const cash = await s.line();
  assert.deepEqual([cash.events.length, cash.paid_papers.map((p) => [p.id, p.tx_id])], [0, [["dl_1", entry.id]]]);
  await closePaper({ deadline: "dl_1", tx_id: entry.id });
  assert.deepEqual(s.calls.at(-1), ["kafka", "deadline_update", { deadline: "dl_1", state: "done" }]);
  assert.deepEqual((await s.line()).paid_papers, []);
});

test("under the cushion it says from when, how much is missing and what could cover it", async (t) => {
  const s = await setup(t);
  updateCashSettings({ daily: false, cushion_cents: 40000 });
  await s.run("receivable_add", { client: "Museo de Valmora", amount: "420", issued_date: "2026-11-01", due_date: "2026-12-10" });
  const scenario = await s.run("create_scenario", { name: "Curso" });
  await s.run("add_scenario_line", { scenario_id: scenario.id, account: "Banco", label: "Matrícula", amount: "-700", start_month: "2027-01" });
  assert.equal((await s.line()).short_from, null);
  const cash = await s.line({ scenario_id: scenario.id });
  assert.deepEqual([cash.short_from, cash.lowest.cents, cash.missing_cents], ["2027-01-01", 30000, 10000]);
  assert.deepEqual(cash.ways.map((w) => [w.kind, w.label, w.amount_cents]), [["claim", "Museo de Valmora", 42000], ["transfer", "Ahorro", 10000]]);
  assert.equal(cash.without.lowest.cents, 100000);
  const told = await s.run("cash_line", { days: 60, scenario_id: scenario.id });
  assert.ok(told.weekly.length < 12 && !told.days && told.scenario.name === "Curso");
});

test("the rest of the spending goes day by day and adds up", async (t) => {
  const s = await setup(t);
  for (const m of ["09", "10", "11"]) await s.run("add_entry", { amount: "-365", date: `2026-${m}-${m === "09" ? 4 : 20 + Number(m) - 10}`.replace(/-(\d)$/, "-0$1"), account: "Banco", counterparty: `Tienda ${m}` });
  await s.run("money_say", { income: 0 });
  const cash = await s.line({ days: 100 });
  assert.equal(cash.daily_cents, 1200);
  assert.equal(cash.start_cents - cash.end_cents, 120000);
});

test("the settings route keeps the cushion and the accounts", async (t) => {
  const s = await setup(t);
  const put = await s.call("PUT", "/api/cash/settings", { cushion_cents: 30000, accounts: [s.savings.id] });
  assert.equal(put.status, 200);
  const cash = (await s.call("GET", "/api/cash?days=30&papers=off")).body;
  assert.deepEqual([cash.start_cents, cash.cushion_cents, cash.accounts.map((a) => a.name)], [500000, 30000, ["Ahorro"]]);
  assert.equal((await s.run("cash_settings", { cushion: "250,50" })).cushion_cents, 25050);
  assert.equal((await s.call("GET", "/api/cash?days=3")).status, 400);
});

test("the family agenda carries the day the money falls short", async (t) => {
  const s = await setup(t);
  const { shortfallItems } = await import("../server/cash.js");
  updateCashSettings({ daily: false, cushion_cents: 90000 });
  await s.run("subscription_create", { merchant: "Seguro Alborada", amount: "312", period: "yearly", next_charge_date: "2027-01-02" });
  const [item] = await shortfallItems("2026-12-22", "2027-01-31", { today: TODAY });
  assert.deepEqual([item.start, item.priority, item.title], ["2027-01-02", "high", "Faltan 212,00 € para no tocar el colchón"]);
  assert.deepEqual(await shortfallItems("2026-12-22", "2026-12-28", { today: TODAY }), []);
});

test("what is already noted for a day to come moves the line that day, once", async (t) => {
  const s = await setup(t);
  updateCashSettings({ daily: false });
  await power(s);
  assert.equal((await s.line()).events.filter((e) => e.label === "Luz del Llano").length, 2, "January and February, by habit");
  await s.run("add_entry", { amount: "-83,12", date: "2026-12-28", account: "Banco", counterparty: "Luz del Llano" });
  await s.run("transfer", { from_account: "Banco", to_account: "Ahorro", amount: "100", date: "2026-12-30" });
  const cash = await s.line();
  assert.equal(cash.start_cents, 100000 - 28100, "today it has not been charged yet");
  assert.deepEqual([s.at(cash, "2026-12-27"), s.at(cash, "2026-12-28"), s.at(cash, "2026-12-30")], [71900, 63588, 53588]);
  const { forecastMonth } = await import("../server/outlook.js");
  const month = forecastMonth({ month: "2026-12", today: TODAY });
  assert.deepEqual(month.lines.filter((l) => l.kind === "noted").map((l) => [l.label, l.date, l.amount_cents]), [["Luz del Llano", "2026-12-28", -8312]], "between one's own accounts nothing is spent");
});

test("looking at the line is not a change to undo", async (t) => {
  const s = await setup(t, [{ id: "dl_luz", kind: "payment", title: "Luz", date: "2027-01-05", amount: 50, document: { issuer: "Luz" } }]);
  await s.run("add_entry", { amount: "-3", date: "2026-12-20", account: "Banco", counterparty: "Café" });
  await s.run("cash_line", {});
  assert.equal((await s.run("undo_list")).steps[0].label, "add_entry");
  await s.run("cash_settings", { cushion: "100" });
  assert.equal((await s.run("undo_list")).steps[0].label, "cash_settings", "what one sets is");
});

test("a payment settles one instalment, not the next one of the same amount", async (t) => {
  const course = { kind: "payment", amount: 60, doc_id: "d_curso", document: { issuer: "Escuela Aldaba" } };
  const s = await setup(t, [{ id: "dl_p2", title: "Segundo plazo", date: "2027-01-30", ...course }, { id: "dl_p1", title: "Primer plazo", date: "2027-01-15", ...course }]);
  updateCashSettings({ daily: false });
  const { entry } = await s.run("add_entry", { amount: "-60", date: "2026-12-21", account: "Banco", counterparty: "Escuela Aldaba" });
  const seen = async () => { const cash = await s.line(); return [cash.paid_papers.map((p) => p.id), cash.events.map((e) => e.source)]; };
  assert.deepEqual(await seen(), [["dl_p1"], ["dl_p2"]]);
  await s.run("tx_attach_doc", { tx_id: entry.id, doc_ref: "hoard://kafka/document/d_curso" });
  assert.deepEqual(await seen(), [["dl_p1"], ["dl_p2"]], "also when the movement carries the document");
});
