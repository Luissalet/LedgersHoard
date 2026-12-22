// Every write of the window is one step that can be taken back, and put again.
import test from "node:test";
import assert from "node:assert/strict";
import { TOOLS } from "../server/agent-tools.js";
import { bootServer, SAMPLE_CSV } from "./helpers.js";

async function setup(t) {
  const s = await bootServer(); t.after(s.stop);
  const ask = async (method, path, body, headers = {}) => {
    const r = await fetch(s.base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, step: Number(r.headers.get("x-ledger-step")) || null, body: await r.json() };
  };
  const account = (await ask("POST", "/api/accounts", { name: "Banco", opening_balance: 10000 })).body;
  const add = async (counterparty, amount = "-12,50", headers) => ask("POST", "/api/entries", { date: "2026-12-04", amount, account_id: account.id, counterparty }, headers);
  const names = async () => (await ask("GET", "/api/entries?limit=100")).body.items.map((e) => e.counterparty).sort();
  return { ...s, ask, account, add, names };
}

test("a deleted movement comes back whole, with its id, tags, papers and shares", async (t) => {
  const s = await setup(t);
  const { id } = (await s.add("Trattoria Lucia")).body;
  await s.ask("PATCH", `/api/entries/${id}`, { tags: ["cumpleaños"], note: "Cena" });
  await s.ask("POST", `/api/entries/${id}/docs`, { doc_ref: "hoard://kafka/document/d_1", label: "Ticket" });
  await s.agent("split_add", { tx_id: id, participants: [{ person: "Inés Calvo" }] });
  const before = (await s.ask("GET", `/api/entries/${id}`)).body, shares = (await s.ask("GET", `/api/entries/${id}/splits`)).body.splits.length;
  assert.equal(shares, 1);
  const gone = await s.ask("DELETE", `/api/entries/${id}`);
  assert.ok(gone.step);
  assert.equal((await s.ask("GET", `/api/entries/${id}`)).status, 404);
  const back = await s.ask("POST", "/api/undo", { step: gone.step });
  assert.equal(back.status, 200);
  assert.deepEqual((await s.ask("GET", `/api/entries/${id}`)).body, before);
  assert.equal((await s.ask("GET", `/api/entries/${id}/splits`)).body.splits.length, 1);
  assert.equal((await s.ask("POST", "/api/undo", { step: back.body.redo })).status, 200);
  assert.deepEqual(await s.names(), []);
});

test("an import is one step, and a group of requests too", async (t) => {
  const s = await setup(t);
  const made = await s.ask("POST", "/api/imports/commit", { csv: SAMPLE_CSV, account_id: s.account.id, filename: "banco.csv" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.ok((await s.names()).length > 1);
  await s.ask("POST", "/api/undo", { step: made.step });
  assert.deepEqual(await s.names(), []);
  assert.deepEqual((await s.ask("GET", "/api/imports")).body, []);
  const one = (await s.add("Uno")).body, two = (await s.add("Dos")).body, group = { "X-Ledger-Group": "g1" };
  const a = await s.ask("DELETE", `/api/entries/${one.id}`, null, group), b = await s.ask("DELETE", `/api/entries/${two.id}`, null, group);
  assert.equal(a.step, b.step);
  await s.ask("POST", "/api/undo", { step: b.step });
  assert.deepEqual(await s.names(), ["Dos", "Uno"]);
});

test("what somebody wrote later is never lost: that step is refused", async (t) => {
  const s = await setup(t);
  const { id } = (await s.add("Bar Lozano")).body;
  const mine = await s.ask("PATCH", `/api/entries/${id}`, { note: "mía" });
  await s.agent("update_entry", { id, note: "del asistente" });
  const refused = await s.ask("POST", "/api/undo", { step: mine.step });
  assert.equal(refused.status, 409);
  assert.equal((await s.ask("GET", `/api/entries/${id}`)).body.note, "del asistente");
  const { steps } = (await s.agent("undo_list")).body;
  assert.deepEqual([steps[0].by, steps[0].label], ["assistant", "update_entry"]);
  assert.equal((await s.agent("undo_change")).body.undone.id, steps[0].id);
  assert.equal((await s.ask("POST", "/api/undo", { step: mine.step })).status, 200, "undone in order, both go back");
  assert.equal((await s.ask("GET", `/api/entries/${id}`)).body.note, "");
  assert.equal((await s.ask("POST", "/api/undo", { step: 9999 })).status, 404);
});

test("a slow request does not take what another window writes while it waits", async (t) => {
  const s = await setup(t);
  const tool = TOOLS.find((x) => x.name === "update_entry"), run = tool.run;
  t.after(() => { tool.run = run; });
  const { id } = (await s.add("Del asistente")).body;
  let started, go;
  const waiting = new Promise((r) => { started = r; }), open = new Promise((r) => { go = r; });
  tool.run = async (a) => { started(); await open; return run(a); };
  const slow = s.agent("update_entry", { id, note: "lenta" });
  await waiting;
  await s.add("Escrito mientras tanto");
  go();
  assert.equal((await slow).status, 200);
  const { steps } = (await s.agent("undo_list")).body;
  assert.equal(steps[0].label, "update_entry");
  assert.equal((await s.agent("undo_change")).body.undone.id, steps[0].id);
  assert.equal((await s.ask("GET", `/api/entries/${id}`)).body.note, "");
  assert.deepEqual(await s.names(), ["Del asistente", "Escrito mientras tanto"]);
});

test("an assistant's undo is one step that puts it back, not two", async (t) => {
  const s = await setup(t);
  await s.add("Café");
  const { redo } = (await s.agent("undo_change")).body;
  assert.deepEqual(await s.names(), []);
  assert.equal((await s.agent("undo_list")).body.steps[0].id, redo);
  assert.equal((await s.agent("undo_change")).status, 200);
  assert.deepEqual(await s.names(), ["Café"]);
  assert.equal((await s.ask("GET", "/api/undo")).body.steps.length, 2, "the account and the movement");
});

test("going back never takes with it what was added later under it", async (t) => {
  const s = await setup(t);
  const goal = await s.agent("savings_goal_create", { name: "Lisboa", target: "800" });
  const step = (await s.agent("undo_list")).body.steps[0].id;
  const id = goal.body.id ?? goal.body.goal?.id;
  assert.equal((await s.agent("savings_goal_contribute", { id, amount: "75" })).status, 200);
  assert.equal((await s.agent("undo_change", { step })).status, 409);
  const account = await s.ask("POST", "/api/accounts", { name: "Otra" });
  await s.ask("POST", "/api/entries", { date: "2026-12-04", amount: "-1", account_id: account.body.id, counterparty: "En la otra" });
  const refused = await s.ask("POST", "/api/undo", { step: account.step });
  assert.deepEqual([refused.status, refused.body.code], [409, "changed_since"]);
  assert.deepEqual(await s.names(), ["En la otra"]);
  assert.equal(JSON.stringify((await s.agent("savings_goals", {})).body).includes("Lisboa"), true);
});

test("reading makes no step", async (t) => {
  const s = await setup(t);
  assert.equal((await s.ask("GET", "/api/entries")).step, null);
  const listed = await s.agent("list_entries", {});
  assert.equal(listed.status, 200);
  assert.equal((await s.ask("GET", "/api/undo")).body.steps.length, 1, "only the account of the start");
});
