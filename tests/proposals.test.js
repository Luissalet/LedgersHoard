// What an agent proposes over the ledger waits until the person decides, field by field.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bootServer } from "./helpers.js";

async function setup(t) {
  const s = await bootServer(); t.after(s.stop);
  const run = async (name, args = {}, extra = {}) => {
    const r = await fetch(`${s.base}/api/agent/call`, { method: "POST", headers: { "Content-Type": "application/json", authorization: `Bearer ${s.token}` }, body: JSON.stringify({ name, arguments: args, ...extra }) });
    const body = await r.json(); assert.equal(r.status, 200, `${name}: ${JSON.stringify(body)}`); return body;
  };
  await run("upsert_account", { name: "Banco", opening_balance: "1000" });
  await run("upsert_account", { name: "Tarjeta" });
  const { entry } = await run("add_entry", { amount: "-42", date: "2026-12-17", account: "Tarjeta", counterparty: "Bazar Oriente" });
  const get = async (id) => (await s.call("GET", `/api/entries/${id}`)).body;
  const decide = async (id, body) => (await s.call("POST", `/api/family/proposals/${id}/decide`, body)).body;
  return { ...s, run, entry, get, decide };
}
const propose = { _mode: "propose" };

test("a movement keeps only the changes the person keeps, and they go back", async (t) => {
  const s = await setup(t);
  const made = await s.run("update_entry", { id: s.entry.id, category: "Casa", note: "Perchas", account: "Banco", ...propose });
  assert.equal(made.proposal.applied, false);
  assert.equal((await s.get(s.entry.id)).note, "", "nothing is written yet");
  const { changes } = (await s.run("proposal_get", { proposal: made.proposal.id }));
  assert.deepEqual(changes.map((c) => c.path).sort(), ["account", "category", "note"]);
  assert.equal(changes.find((c) => c.path === "category").label, "Categoría");
  await s.decide(made.proposal.id, { keep: changes.filter((c) => c.path !== "account").map((c) => c.id) });
  const after = await s.get(s.entry.id);
  assert.deepEqual([after.category_name, after.note, after.account_name], ["Casa", "Perchas", "Tarjeta"]);
  await s.call("POST", `/api/family/proposals/${made.proposal.id}/undo`, {});
  const back = await s.get(s.entry.id);
  assert.deepEqual([back.category_name, back.note], [null, ""]);
});

test("a new movement, a deletion, a budget, a subscription, an invoice and a scenario wait too", async (t) => {
  const s = await setup(t);
  const steps = [
    ["add_entry", { amount: "-9,90", date: "2026-12-20", account: "Banco", counterparty: "Papelería Tejo", tags: ["curso"] }, async () => (await s.run("list_entries", { text: "Tejo" })).items?.length ?? 0, 1],
    ["delete_entry", { id: s.entry.id }, async () => (await s.call("GET", `/api/entries/${s.entry.id}`)).status, 404],
    ["set_budget", { category: "Comida", amount: "400" }, async () => (await s.run("list_categories")).categories.find((c) => c.name === "Comida").monthly_budget, 40000],
    ["subscription_create", { merchant: "Cinemar", amount: "14,99", next_charge_date: "2027-01-03" }, async () => (await s.run("subscriptions_list")).subscriptions.filter((x) => x.merchant === "Cinemar").length, 1],
    ["receivable_add", { client: "Editorial Cárabo", amount: "680", issued_date: "2026-12-10", due_date: "2027-01-10" }, async () => (await s.run("receivables_list")).receivables?.length ?? 0, 1],
    ["create_scenario", { name: "Mudanza" }, async () => (await s.run("list_scenarios")).scenarios?.length ?? (await s.run("list_scenarios")).length, 1],
  ];
  for (const [name, args, read, wanted] of steps) {
    const before = await read();
    const made = await s.run(name, { ...args, ...propose });
    assert.equal(made.proposal?.applied, false, name);
    assert.deepEqual(await read(), before, `${name} waits`);
    const out = await s.decide(made.proposal.id, { keep: "all" });
    assert.ok(out.ok !== false, `${name}: ${JSON.stringify(out)}`);
    assert.deepEqual(await read(), wanted, `${name} kept`);
    await s.call("POST", `/api/family/proposals/${made.proposal.id}/undo`, {});
    assert.deepEqual(await read(), before, `${name} undone`);
  }
});

test("a movement proposed with a category that is new can be kept, and the errand goes on", async (t) => {
  const s = await setup(t);
  const made = await s.run("add_entry", { amount: "-35", date: "2026-12-20", account: "Banco", counterparty: "Clínica Tejo", category: "Veterinario", create_category: true, ...propose });
  await s.run("update_entry", { id: s.entry.id, category: "Juguetes", create_category: true, ...propose, _proposal: made.proposal.id });
  await s.run("update_entry", { id: s.entry.id, note: "Papel", ...propose, _proposal: made.proposal.id });
  assert.equal((await s.run("list_categories")).categories.some((c) => c.name === "Veterinario"), false, "nothing is written yet");
  const out = await s.decide(made.proposal.id, { keep: "all" });
  assert.equal(out.kept.length, 3, JSON.stringify(out));
  const [entry] = (await s.run("list_entries", { text: "Clínica" })).items;
  assert.deepEqual([entry.category_name, (await s.get(s.entry.id)).category_name], ["Veterinario", "Juguetes"]);
  assert.equal((await s.run("list_categories")).categories.find((c) => c.name === "Veterinario").kind, "expense");
});

test("what an agent records goes away whole, and what was already in the ledger only loses its paper", async (t) => {
  const s = await setup(t);
  const last = () => JSON.parse(fs.readFileSync(path.join(s.dataDir, "agent_journal.jsonl"), "utf8").trim().split("\n").at(-1));
  const put = async (body) => (await (await fetch(`${s.base}/api/agent/changes/put`, { method: "POST", headers: { "Content-Type": "application/json", authorization: `Bearer ${s.token}` }, body: JSON.stringify(body) })).json());
  const steps = () => (last().changes ?? []).map((c) => [c.uri.split("/")[3], c.op, c.path.split("/")[0]]);
  const paper = (n) => ({ uri: `hoard://kafka/document/d_${n}`, title: `Factura ${n}` });

  const made = await s.run("expense_record", { expense: { merchant: "Talleres Roble", amount: 121, date: "2026-12-18", document: paper(1) }, account: "Banco" });
  assert.deepEqual([made.action, last().seen, steps()], ["created", "all", [["tx", "insert", ""]]]);
  await s.run("expense_record", { expense: { merchant: "Talleres Roble", amount: 121, date: "2026-12-18", document: paper(1) } });
  assert.deepEqual([last().seen, steps()], ["all", []], "it was there and nothing was written");
  const linked = await s.run("expense_record", { expense: { merchant: "Bazar Oriente", amount: 42, date: "2026-12-17", document: paper(2) } });
  assert.deepEqual([linked.action, linked.tx_id, steps()], ["linked", s.entry.id, [["tx", "insert", "documents"]]]);
  assert.equal((await put({ uri: `hoard://ledger/tx/${s.entry.id}`, path: last().changes[0].path, op: "delete" })).ok, true);
  assert.deepEqual((await s.get(s.entry.id)).docs, []);
  assert.equal((await put({ uri: `hoard://ledger/tx/${made.tx_id}`, op: "delete" })).ok, true);
  assert.equal((await s.call("GET", `/api/entries/${made.tx_id}`)).status, 404);

  const { out, in: into } = await s.run("transfer", { from: "Banco", to: "Tarjeta", amount: "50", date: "2026-12-19", from_account: "Banco", to_account: "Tarjeta" }).catch(() => ({}));
  if (out) assert.deepEqual([out.id, into.id].length, steps().length);

  await s.run("upsert_category", { name: "Tebeos", kind: "expense" });
  assert.deepEqual(steps(), [["category", "insert", ""]]);
  await s.run("upsert_category", { name: "Tebeos", kind: "expense", color: "#335577" });
  assert.deepEqual(steps(), [["category", "set", "color"]]);
});

test("a pasted receipt goes away whole and can be pasted again", async (t) => {
  const s = await bootServer(); t.after(s.stop);
  const run = async (name, args) => { const r = await s.agent(name, args); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  await run("upsert_account", { name: "Banco", opening_balance: "1000" });
  const receipt = { subject: "Factura de Neumáticos Haya", text: "Factura de Neumáticos Haya\nCambio de ruedas\nTotal: 210,00 €\nFecha: 18/12/2026" };
  const read = await run("mail_paste", receipt);
  const [step] = JSON.parse(fs.readFileSync(path.join(s.dataDir, "agent_journal.jsonl"), "utf8").trim().split("\n").at(-1)).changes;
  assert.deepEqual([read.state, step.uri, step.op, step.path], ["recorded", `hoard://ledger/tx/${read.entry.id}`, "insert", ""]);
  const gone = await s.call("POST", "/api/agent/changes/put", { uri: step.uri, op: "delete" }, { authorization: `Bearer ${s.token}` });
  assert.equal(gone.body.ok, true, JSON.stringify(gone.body));
  assert.equal((await run("mail_paste", receipt)).state, "recorded");
});

test("the lines of a scenario are changes of the scenario", async (t) => {
  const s = await setup(t);
  const scenario = await s.run("create_scenario", { name: "Curso" });
  const made = await s.run("add_scenario_line", { scenario_id: scenario.id, account: "Banco", label: "Matrícula", amount: "-96", start_month: "2027-01", ...propose });
  await s.run("add_scenario_line", { scenario_id: scenario.id, account: "Banco", label: "Libros", amount: "-40", start_month: "2027-02", ...propose, _proposal: made.proposal.id });
  const { changes } = await s.run("proposal_get", { proposal: made.proposal.id });
  assert.deepEqual(changes.map((c) => [c.op, c.label]), [["insert", "Matrícula"], ["insert", "Libros"]]);
  await s.decide(made.proposal.id, { keep: [changes[0].id], discard: [changes[1].id] });
  assert.deepEqual((await s.run("get_scenario", { id: scenario.id, scenario_id: scenario.id })).lines.map((l) => [l.label, l.amount_cents, l.id === changes[0].path.split("/")[1]]), [["Matrícula", -9600, true]]);
});
