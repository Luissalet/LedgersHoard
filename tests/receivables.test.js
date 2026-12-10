// Cobros: the notice ladder (day 1, 7, 14), never twice for the same step, the
// escalation to the user with the client's history, the reconciliation of a
// payment found in the ledger and the REST routes.
import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { db } from "../server/db.js";
import { addDays, today } from "../server/dates.js";
import { setDraftWriter } from "../server/receivables.js";
import { setNotifyBackends, resetNotifyBackends } from "../server/notifications.js";

const quiet = () => setNotifyBackends({ hub: async () => {}, notifyHub: null, platform: () => "linux" });

/** An invoice due `daysAgo` days before `today`. */
const invoice = (over = {}) => ({
  client: "Talleres Ejemplo", email: "cliente@ejemplo.com", concept: "Revisión de la furgoneta",
  amount: "1.250,00", issued_date: "2026-10-01", due_date: "2026-10-20", reference: "2026-014",
  payment_terms: "Transferencia a ES00 0000 0000 0000 0000 0000", ...over,
});

test("the ladder: day 1 a reminder, day 7 a firmer one, day 14 the user and never twice", async () => {
  const s = await bootServer();
  quiet();
  setDraftWriter(async () => null);          // no model in tests: the templates
  try {
    const made = await s.call("POST", "/api/receivables", invoice());
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id = made.body.id;
    assert.ok(["pending", "overdue"].includes(made.body.status), made.body.status);

    // the day it is due: nothing yet
    const due = await s.call("POST", "/api/receivables/check", { today: "2026-10-20" });
    assert.equal(due.status, 200);
    assert.equal(due.body.drafts.length, 0);

    // day 1: a plain reminder
    const day1 = await s.call("POST", "/api/receivables/check", { today: "2026-10-21" });
    assert.equal(day1.body.drafts.length, 1);
    assert.equal(day1.body.drafts[0].notice.step, 1);
    assert.match(day1.body.drafts[0].notice.body, /1 día/);
    assert.match(day1.body.drafts[0].notice.body, /1\.250,00/);

    // running it again the same day adds nothing
    const again = await s.call("POST", "/api/receivables/check", { today: "2026-10-21" });
    assert.equal(again.body.drafts.length, 0, "no second notice for the same step");

    // day 7: the firmer one, with the amount, the reference and how to pay
    const day7 = await s.call("POST", "/api/receivables/check", { today: "2026-10-27" });
    assert.equal(day7.body.drafts.length, 1);
    const firm = day7.body.drafts[0].notice;
    assert.equal(firm.step, 2);
    assert.match(firm.body, /2026-014/);
    assert.match(firm.body, /1\.250,00/);
    assert.match(firm.body, /Transferencia a ES00/);
    assert.match(firm.body, /7 días/);

    // day 14: no mail to the client, a notification to the user with the whole history
    const day14 = await s.call("POST", "/api/receivables/check", { today: "2026-11-03" });
    assert.equal(day14.body.drafts.length, 0, "the client is not written to at day 14");
    assert.equal(day14.body.escalated.length, 1);
    assert.equal(day14.body.escalated[0].days, 14);
    assert.equal(day14.body.escalated[0].history.length, 1);
    assert.equal(day14.body.escalated[0].history[0].notices.length, 3);

    const notes = await s.call("GET", "/api/mail/notifications?kind=receivables.escalated");
    assert.equal(notes.body.notifications.length, 1);
    assert.match(notes.body.notifications[0].title, /Talleres Ejemplo/);
    assert.match(notes.body.notifications[0].body, /14 días/);

    // and the escalation is not repeated either
    const day15 = await s.call("POST", "/api/receivables/check", { today: "2026-11-04" });
    assert.equal(day15.body.escalated.length, 0);

    // the invoice detail carries the timeline
    const detail = await s.call("GET", `/api/receivables/${id}`);
    assert.equal(detail.body.notices.length, 3);
    assert.deepEqual(detail.body.notices.map((n) => n.step), [1, 2, 3]);
    assert.equal(detail.body.receivable.status, "overdue");
    assert.ok(detail.body.receivable.days_overdue > 0);
  } finally {
    setDraftWriter(null);
    resetNotifyBackends();
    await s.stop();
  }
});

test("the model rewrites the text only when it keeps the amount and the reference", async () => {
  const s = await bootServer();
  quiet();
  try {
    await s.call("POST", "/api/receivables", invoice());
    setDraftWriter(async ({ template }) => `${template.body}\n\n(reescrito)`);
    const kept = await s.call("POST", "/api/receivables/check", { today: "2026-10-21" });
    assert.equal(kept.body.drafts[0].source, "modelo");
    assert.match(kept.body.drafts[0].notice.body, /reescrito/);

    // a rewrite that loses the amount falls back to the template
    await s.call("POST", "/api/receivables", invoice({ client: "Otra Casa", reference: "2026-015", due_date: "2026-10-20" }));
    setDraftWriter(async () => "Págame, por favor.");
    const lost = await s.call("POST", "/api/receivables/check", { today: "2026-10-21" });
    const other = lost.body.drafts.find((d) => d.receivable.client === "Otra Casa");
    assert.equal(other.source, "plantilla");
    assert.match(other.notice.body, /1\.250,00/);
  } finally {
    setDraftWriter(null);
    resetNotifyBackends();
    await s.stop();
  }
});

test("a paused invoice is never chased and a paid one stops the drafts", async () => {
  const s = await bootServer();
  quiet();
  setDraftWriter(async () => null);
  try {
    const a = (await s.call("POST", "/api/receivables", invoice({ client: "En Pausa" }))).body;
    const b = (await s.call("POST", "/api/receivables", invoice({ client: "Cobrada", reference: "2026-016" }))).body;
    await s.call("POST", `/api/receivables/${a.id}/pause`, { paused: true });
    await s.call("POST", `/api/receivables/${b.id}/paid`, { date: "2026-10-21" });

    const run = await s.call("POST", "/api/receivables/check", { today: "2026-10-21" });
    assert.equal(run.body.drafts.length, 0);
    assert.equal(run.body.escalated.length, 0);

    const list = await s.call("GET", "/api/receivables");
    const paused = list.body.receivables.find((r) => r.id === a.id);
    const paid = list.body.receivables.find((r) => r.id === b.id);
    assert.equal(paused.status, "paused");
    assert.equal(paid.status, "paid");
    assert.equal(paid.paid_date, "2026-10-21");
    assert.equal(list.body.summary.counts.paused, 1);
    assert.equal(list.body.summary.counts.overdue, 0);
  } finally {
    setDraftWriter(null);
    resetNotifyBackends();
    await s.stop();
  }
});

test("a payment in the ledger that matches an invoice is proposed, and accepting it marks it paid with a thank-you draft", async () => {
  const s = await bootServer();
  quiet();
  setDraftWriter(async () => null);
  try {
    const account = (await s.call("POST", "/api/accounts", { name: "Banco", type: "bank", opening_balance: 0 })).body;
    const paymentDate = addDays(today(), -1);
    const inv = (await s.call("POST", "/api/receivables", invoice({
      issued_date: addDays(paymentDate, -20), due_date: addDays(paymentDate, -2),
    }))).body;

    // an income with the same amount and the client's name
    const entry = await s.call("POST", "/api/entries", {
      date: paymentDate, amount: "1.250,00", account_id: account.id, counterparty: "Talleres Ejemplo", note: "Factura 2026-014",
    });
    assert.equal(entry.status, 201, JSON.stringify(entry.body));

    const sweep = await s.call("POST", "/api/receivables/sweep", {});
    assert.equal(sweep.status, 200);
    assert.equal(sweep.body.proposals.length, 1);
    const proposal = sweep.body.proposals[0];
    assert.equal(proposal.receivable_id, inv.id);

    // nothing is marked paid by itself
    assert.equal((await s.call("GET", `/api/receivables/${inv.id}`)).body.receivable.status, "overdue");

    const accepted = await s.call("POST", `/api/receivables/proposals/${proposal.id}/accept`, {});
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal(accepted.body.receivable.status, "paid");
    assert.equal(accepted.body.receivable.paid_date, paymentDate);
    assert.equal(accepted.body.receivable.paid_entry_id, entry.body.id);
    assert.equal(accepted.body.notice.step, 0);
    assert.equal(accepted.body.notice.state, "draft");
    assert.match(accepted.body.notice.body, /He recibido el pago de 1\.250,00/);

    // the same payment is not proposed twice
    const again = await s.call("POST", "/api/receivables/sweep", {});
    assert.equal(again.body.proposals.length, 0);
  } finally {
    setDraftWriter(null);
    resetNotifyBackends();
    await s.stop();
  }
});

test("a payment with another amount or another payer is not proposed", async () => {
  const s = await bootServer();
  quiet();
  try {
    const account = (await s.call("POST", "/api/accounts", { name: "Banco", type: "bank", opening_balance: 0 })).body;
    await s.call("POST", "/api/receivables", invoice());
    await s.call("POST", "/api/entries", { date: "2026-10-22", amount: "1.200,00", account_id: account.id, counterparty: "Talleres Ejemplo" });
    await s.call("POST", "/api/entries", { date: "2026-10-22", amount: "1.250,00", account_id: account.id, counterparty: "Panadería Otra" });
    const sweep = await s.call("POST", "/api/receivables/sweep", {});
    assert.equal(sweep.body.proposals.length, 0);
  } finally {
    resetNotifyBackends();
    await s.stop();
  }
});

test("routes: create, list with filters, edit, drafts, discard, send without mail and delete", async () => {
  const s = await bootServer();
  quiet();
  setDraftWriter(async () => null);
  try {
    const bad = await s.call("POST", "/api/receivables", { client: "Sin importe", due_date: "2026-10-20" });
    assert.equal(bad.status, 400);

    const created = await s.call("POST", "/api/receivables", invoice());
    assert.equal(created.status, 201);
    assert.equal(created.body.amount_cents, 125000);
    assert.equal(created.body.amount, "1.250,00 €");

    const list = await s.call("GET", "/api/receivables?status=overdue");
    assert.equal(list.body.receivables.length, 1);
    assert.equal(list.body.summary.overdue_cents, 125000);
    assert.equal((await s.call("GET", "/api/receivables?status=paid")).body.receivables.length, 0);

    const edited = await s.call("PATCH", `/api/receivables/${created.body.id}`, { amount: "1.300,00", concept: "Revisión y frenos" });
    assert.equal(edited.body.amount_cents, 130000);
    assert.equal(edited.body.concept, "Revisión y frenos");

    await s.call("POST", "/api/receivables/check", { today: "2026-10-21" });
    const drafts = await s.call("GET", "/api/receivables/drafts");
    assert.equal(drafts.body.drafts.length, 1);
    const draft = drafts.body.drafts[0];

    const changed = await s.call("PATCH", `/api/receivables/notices/${draft.id}`, { body: "Texto corregido a mano." });
    assert.equal(changed.body.body, "Texto corregido a mano.");

    // no mail source in tests: the text comes back to copy and nothing is marked sent
    const sent = await s.call("POST", `/api/receivables/notices/${draft.id}/send`, {});
    assert.equal(sent.status, 200);
    assert.equal(sent.body.sent, false);
    assert.equal(sent.body.copy.to, "cliente@ejemplo.com");
    assert.equal(sent.body.notice.state, "draft");

    const discarded = await s.call("POST", `/api/receivables/notices/${draft.id}/discard`, {});
    assert.equal(discarded.body.state, "discarded");
    assert.equal((await s.call("GET", "/api/receivables/drafts")).body.drafts.length, 0);

    const removed = await s.call("DELETE", `/api/receivables/${created.body.id}`);
    assert.equal(removed.body.ok, true);
    assert.equal((await s.call("GET", "/api/receivables")).body.receivables.length, 0);
    assert.equal((await s.call("GET", `/api/receivables/${created.body.id}`)).status, 404);
  } finally {
    setDraftWriter(null);
    resetNotifyBackends();
    await s.stop();
  }
});

test("the tools are in the catalogue and the settings keep the deadlines in order", async () => {
  const s = await bootServer();
  quiet();
  try {
    const tools = await s.call("GET", "/api/agent/tools", null, { Authorization: `Bearer ${s.token}` });
    const names = (tools.body.tools || tools.body).map((t) => t.name);
    for (const name of ["receivables_list", "receivable_add", "receivable_update", "receivables_check", "receivable_drafts", "receivable_send", "receivable_mark_paid"]) {
      assert.ok(names.includes(name), `${name} missing`);
    }

    const added = await s.agent("receivable_add", { client: "Cliente MCP", amount: "300", issued_date: "2026-10-01", due_date: "2026-10-20", reference: "MCP-1" });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    assert.equal(added.body.receivable.amount_cents, 30000);

    const listed = await s.agent("receivables_list", {});
    assert.equal(listed.body.receivables.length, 1);

    const checked = await s.agent("receivables_check", { today: "2026-10-21" });
    assert.equal(checked.body.drafts.length, 1);

    const drafts = await s.agent("receivable_drafts", {});
    assert.equal(drafts.body.drafts.length, 1);

    const paid = await s.agent("receivable_mark_paid", { ref: "MCP-1", date: "2026-10-22" });
    assert.equal(paid.body.receivable.status, "paid");

    const bad = await s.call("PUT", "/api/receivables/settings", { step1_days: 10, step2_days: 5 });
    assert.equal(bad.status, 400);
    const good = await s.call("PUT", "/api/receivables/settings", { step1_days: 2, step2_days: 9, escalate_days: 21, tone: "formal" });
    assert.equal(good.body.step1_days, 2);
    assert.equal(good.body.tone, "formal");
  } finally {
    resetNotifyBackends();
    await s.stop();
  }
});

test("payment sweep only proposes matching account and invoice currencies", async () => {
  const s = await bootServer();
  quiet();
  try {
    const date = today();
    const account = async (currency) => {
      const result = await s.call("POST", "/api/accounts", { name: currency + " account", type: "bank", currency });
      assert.equal(result.status, 201);
      return result.body.id;
    };
    const addIncome = async (id) => {
      const result = await s.call("POST", "/api/entries", {
        date, amount: "12,50", account_id: id, counterparty: "Example Studio", note: "TEST-001",
      });
      assert.equal(result.status, 201);
      return result.body.id;
    };
    const usdAccount = await account("USD");
    await addIncome(usdAccount);
    const matchingIncome = await addIncome(await account("EUR"));
    const invoice = await s.call("POST", "/api/receivables", {
      client: "Example Studio", amount: "12,50", currency: "EUR", issued_date: addDays(date, -1), due_date: date, reference: "TEST-001",
    });
    assert.equal(invoice.status, 201);
    const sweep = await s.call("POST", "/api/receivables/sweep", {});
    assert.equal(sweep.status, 200);
    assert.deepEqual(sweep.body.proposals.map((r) => r.entry_id), [matchingIncome]);
  } finally {
    resetNotifyBackends();
    await s.stop();
  }
});

test("an invoice tracks partial income up to settlement without adding movements", async (t) => {
  const s = await bootServer();
  t.after(() => s.stop());
  const date = today();
  const { body: account } = await s.call("POST", "/api/accounts", { name: "Example bank", type: "bank" });
  const { body: bill } = await s.call("POST", "/api/receivables", invoice({
    amount: "100,00", issued_date: date, due_date: date,
  }));
  const base = "/api/receivables/" + bill.id;
  const entry = async (cents, counterparty) => {
    const made = await s.call("POST", "/api/entries", { account_id: account.id, amount_cents: cents, date, counterparty });
    assert.equal(made.status, 201);
    return made.body;
  };
  const first = await entry(4000, "Example deposit");
  const second = await entry(6000, bill.client);
  const candidates = await s.call("GET", base + "/payment-candidates?q=deposit");
  assert.deepEqual(candidates.body.items.map((row) => row.entry_id), [first.id]);

  const linked = await s.call("POST", base + "/payments", { entry_id: first.id });
  assert.equal(linked.status, 200);
  assert.equal(linked.body.receivable.status, "pending");
  assert.equal(linked.body.receivable.paid_cents, 4000);
  assert.equal(linked.body.receivable.remaining_cents, 6000);
  assert.equal(linked.body.payments[0].uri, "hoard://ledger/tx/" + first.id);
  const retry = await s.call("POST", base + "/payments", { entry_id: first.id });
  assert.equal(retry.body.payments.length, 1);
  const summary = await s.call("GET", "/api/receivables");
  assert.equal(summary.body.summary.pending_cents, 6000);
  assert.equal(summary.body.summary.paid_cents, 4000);
  const agenda = await s.call("GET", "/api/agenda/upcoming");
  assert.match(agenda.body.items.find((row) => row.url === linked.body.receivable.uri).detail, /60,00/);

  const sweep = await s.call("POST", "/api/receivables/sweep", {});
  const proposal = sweep.body.proposals.find((row) => row.entry_id === second.id);
  assert.ok(proposal);
  const settled = await s.call("POST", "/api/receivables/proposals/" + proposal.id + "/accept", {});
  assert.equal(settled.status, 200);
  assert.equal(settled.body.receivable.status, "paid");
  assert.equal(settled.body.receivable.remaining_cents, 0);
  assert.equal((await s.call("GET", base)).body.payments.length, 2);
  assert.equal((await s.call("GET", "/api/entries")).body.total, 2);
  assert.equal((await s.call("GET", "/api/receivables")).body.summary.paid_cents, 10000);
});

test("a grouped income can be allocated across invoices and keeps its unapplied balance", async (t) => {
  const s = await bootServer();
  t.after(() => s.stop());
  const date = today();
  const { body: account } = await s.call("POST", "/api/accounts", { name: "Example bank", type: "bank" });
  const create = (amount, reference) => s.call("POST", "/api/receivables", invoice({
    amount, reference, issued_date: date, due_date: date,
  }));
  const { body: first } = await create("60,00", "EXAMPLE-A");
  const { body: second } = await create("40,00", "EXAMPLE-B");
  const { body: entry } = await s.call("POST", "/api/entries", {
    account_id: account.id, amount_cents: 10000, counterparty: "Example grouped payment",
  });
  const firstPath = "/api/receivables/" + first.id;
  const { body: candidates } = await s.call("GET", firstPath + "/payment-candidates");
  assert.equal(candidates.items[0].available_cents, 10000);
  assert.equal(candidates.items[0].amount_cents, 6000);

  const firstApplied = await s.call("POST", firstPath + "/payments", { entry_id: entry.id });
  assert.equal(firstApplied.status, 200);
  assert.equal(firstApplied.body.receivable.status, "paid");
  const applySecond = () => s.agent("receivable_record_payment", { ref: second.id, entry_id: entry.id, amount_cents: 3000 });
  const secondApplied = await applySecond();
  assert.equal(secondApplied.status, 200);
  assert.equal(secondApplied.body.receivable.remaining_cents, 1000);
  assert.equal((await applySecond()).body.payments.length, 1);

  const { body: movement } = await s.call("GET", "/api/entries/" + entry.id);
  assert.deepEqual(movement.receivables.map(({ id, amount_cents }) => [id, amount_cents]), [[first.id, 6000], [second.id, 3000]]);
  assert.equal(movement.receivable_available.cents, 1000);
  assert.equal(movement.amount_cents, 10000);
  assert.equal((await s.call("GET", "/api/entries")).body.total, 1);
});

test("unlinking an allocation reopens a settled invoice and releases that share of the income", async (t) => {
  const s = await bootServer();
  t.after(() => s.stop());
  const date = today();
  const { body: account } = await s.call("POST", "/api/accounts", { name: "Example bank", type: "bank" });
  const create = (amount, reference) => s.call("POST", "/api/receivables", invoice({
    amount, reference, issued_date: date, due_date: date,
  }));
  const { body: first } = await create("60,00", "EXAMPLE-A");
  const { body: second } = await create("40,00", "EXAMPLE-B");
  const base = (bill) => "/api/receivables/" + bill.id;
  const { body: entry } = await s.call("POST", "/api/entries", { account_id: account.id, amount_cents: 10000 });
  const firstLinked = await s.call("POST", base(first) + "/payments", { entry_id: entry.id });
  assert.equal(firstLinked.body.receivable.status, "paid");
  assert.equal((await s.call("POST", base(second) + "/payments", { entry_id: entry.id })).body.receivable.status, "paid");

  const endpoint = base(first) + "/payments/" + firstLinked.body.payments[0].id;
  const unlinked = await s.call("DELETE", endpoint);
  assert.equal(unlinked.status, 200);
  assert.equal(unlinked.body.receivable.status, "pending");
  assert.equal(unlinked.body.receivable.remaining_cents, 6000);
  assert.equal(unlinked.body.payments.length, 0);
  assert.equal((await s.call("DELETE", endpoint)).body.receivable.remaining_cents, 6000);
  const { body: movement } = await s.call("GET", "/api/entries/" + entry.id);
  assert.deepEqual(movement.receivables.map((bill) => bill.id), [second.id]);
  assert.equal(movement.receivable_available.cents, 6000);
  const { body: agenda } = await s.call("GET", "/api/agenda/upcoming");
  assert.ok(agenda.items.some((row) => row.url === unlinked.body.receivable.uri));
});

test("an income address finds matching invoice balances and proposes an amount to apply", async (t) => {
  const s = await bootServer();
  t.after(() => s.stop());
  const date = today();
  const { body: account } = await s.call("POST", "/api/accounts", { name: "Example bank", type: "bank" });
  const create = (amount, reference, currency) => s.call("POST", "/api/receivables", invoice({
    amount, reference, currency, issued_date: date, due_date: date,
  }));
  const { body: first } = await create("60,00", "EXAMPLE-A", "EUR");
  const { body: second } = await create("40,00", "EXAMPLE-B", "EUR");
  await create("100,00", "EXAMPLE-C", "USD");
  const { body: entry } = await s.call("POST", "/api/entries", { account_id: account.id, amount_cents: 10000 });
  const base = "/api/entries/" + entry.id;
  assert.equal((await s.call("GET", base)).body.receivable_available.cents, 10000);
  const candidates = await s.call("GET", base + "/receivable-candidates?q=example");
  assert.deepEqual(candidates.body.items.map((row) => row.uri), [first, second].map((r) => "hoard://ledger/receivable/" + r.id));
  const result = await s.agent("receivable_payment_candidates", { entry_id: entry.id, q: "example-a" });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.items.map((row) => [row.id, row.amount_cents]), [[first.id, 6000]]);
  await s.agent("receivable_record_payment", { ref: first.id, entry_id: entry.id, amount_cents: 5000 });
  const rest = await s.call("GET", base + "/receivable-candidates");
  assert.equal(rest.body.available.cents, 5000);
  assert.deepEqual(rest.body.items.map((row) => row.id), [second.id]);
});

test("invoice search combines reference and status and returns the direct result address", async (t) => {
  const s = await bootServer();
  t.after(() => s.stop());
  const date = today();
  const create = (reference) => s.call("POST", "/api/receivables", invoice({
    reference, issued_date: date, due_date: date,
  }));
  const { body: target } = await create("REVISIÓN-001");
  await create("REVISIÓN-002");
  await s.call("POST", "/api/receivables/" + target.id + "/pause", { paused: true });
  const found = await s.call("GET", "/api/receivables?q=revision&status=paused");
  assert.deepEqual(found.body.receivables.map((item) => item.path), [`#/cobros?receivable=${target.id}`]);
});

test("the detail of a payment movement links back to a legacy paid invoice", async (t) => {
  const s = await bootServer();
  t.after(() => s.stop());
  const date = today();
  const { body: account } = await s.call("POST", "/api/accounts", { name: "Example bank", type: "bank" });
  const { body: bill } = await s.call("POST", "/api/receivables", invoice({ issued_date: date, due_date: date }));
  const { body: entry } = await s.call("POST", "/api/entries", { account_id: account.id, amount_cents: bill.amount_cents });
  const path = "/api/entries/" + entry.id;
  assert.equal((await s.call("GET", path)).body.receivable, null);
  const closed = await s.call("POST", "/api/receivables/" + bill.id + "/paid", { entry_id: entry.id });
  assert.equal(closed.status, 200);
  assert.deepEqual((await s.call("GET", path)).body.receivable, {
    id: bill.id, client: bill.client, reference: bill.reference,
    uri: "hoard://ledger/receivable/" + bill.id, path: "#/cobros?receivable=" + bill.id,
  });
});

test("a legacy cross-currency payment proposal cannot settle an invoice", async () => {
  const s = await bootServer();
  try {
    const date = today();
    const account = await s.call("POST", "/api/accounts", { name: "USD test account", type: "bank", currency: "USD" });
    assert.equal(account.status, 201);
    const entry = await s.call("POST", "/api/entries", {
      date, amount: "12,50", account_id: account.body.id, counterparty: "Example Studio", note: "TEST-002",
    });
    assert.equal(entry.status, 201);
    const invoice = await s.call("POST", "/api/receivables", {
      client: "Example Studio", amount: "12,50", currency: "EUR", due_date: date, reference: "TEST-002",
    });
    assert.equal(invoice.status, 201);
    db().prepare("INSERT INTO receivable_proposals (id, receivable_id, entry_id, reason, state, created_at) VALUES (?, ?, ?, ?, 'pending', ?)").run("legacy-proposal", invoice.body.id, entry.body.id, "legacy", date);
    const rejected = await s.call("POST", "/api/receivables/proposals/legacy-proposal/accept", {});
    assert.equal(rejected.status, 409);
    assert.equal(rejected.body.code, "currency_mismatch");
    const detail = await s.call("GET", "/api/receivables/" + invoice.body.id);
    assert.equal(detail.body.receivable.status, "pending");
    assert.equal(detail.body.receivable.paid_entry_id, null);
  } finally {
    await s.stop();
  }
});

test("legacy proposals show a localized currency mismatch in both lists and can be dismissed", async () => {
  const s = await bootServer();
  try {
    const date = today();
    const { body: account } = await s.call("POST", "/api/accounts", { name: "USD test account", type: "bank", currency: "USD" });
    const { body: entry } = await s.call("POST", "/api/entries", { date, amount: "12,50", account_id: account.id, counterparty: "Example Studio" });
    const { body: invoice } = await s.call("POST", "/api/receivables", { client: "Example Studio", amount: "12,50", currency: "EUR", due_date: addDays(date, 1) });
    const id = "legacy-proposal";
    db().prepare("INSERT INTO receivable_proposals (id, receivable_id, entry_id, reason, state, created_at) VALUES (?, ?, ?, ?, 'pending', ?)").run(id, invoice.id, entry.id, "legacy", date);
    const listUrl = "/api/receivables/proposals";
    const detailUrl = "/api/receivables/" + invoice.id;
    const proposalUrl = listUrl + "/" + id;
    for (const [language, reason] of [
      ["es-ES", /La divisa del ingreso/],
      ["en-GB", /The payment currency/],
    ]) {
      const headers = { "Accept-Language": language };
      for (const url of [listUrl, detailUrl]) {
        const response = await s.call("GET", url, null, headers);
        assert.equal(response.status, 200);
        const [proposal] = response.body.proposals;
        assert.equal(proposal.id, id);
        assert.equal(proposal.state, "pending");
        assert.equal(proposal.incompatibility, "currency_mismatch");
        assert.equal(proposal.entry_currency, "USD");
        assert.match(proposal.incompatibility_reason, reason);
      }
      const rejected = await s.call("POST", proposalUrl + "/accept", {}, headers);
      assert.equal(rejected.status, 409);
      assert.equal(rejected.body.code, "currency_mismatch");
      assert.match(rejected.body.error, reason);
    }
    const dismissed = await s.call("POST", proposalUrl + "/dismiss", {});
    assert.equal(dismissed.status, 200);
    assert.deepEqual((await s.call("GET", listUrl)).body.proposals, []);
    const detail = (await s.call("GET", detailUrl)).body;
    assert.equal(detail.proposals[0].state, "dismissed");
    assert.equal(detail.receivable.status, "pending");
    assert.equal(detail.receivable.paid_entry_id, null);
  } finally { await s.stop(); }
});
