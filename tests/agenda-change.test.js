// What the family calendar changes in Ledger, over the same route the Hub calls, and what puts each change back.
import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { installFakeSource, captureNotifications } from "./mail-helpers.js";
import * as engine from "../server/mail-engine.js";
import { addDays, today } from "../server/dates.js";
import { createSubscription, getSubscription } from "../server/subscriptions.js";
import { getReceivable } from "../server/receivables.js";
import { listEntries } from "../server/entries.js";

const day = (n) => addDays(today(), n);
const long = (n) => new Date(`${day(n)}T12:00:00Z`).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

test("the calendar moves, closes and puts back what Ledger has on it", async (t) => {
  const sink = captureNotifications(), s = await bootServer();
  t.after(async () => { sink.restore(); await s.stop(); });
  const call = async (path, body) => {
    const r = await fetch(`${s.base}${path}`, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", authorization: `Bearer ${s.token}` }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const items = async () => (await call(`/api/family/agenda?from=${day(0)}&to=${day(60)}`)).body.items;
  const change = (body) => call("/api/family/agenda/change", body);
  await s.agent("upsert_account", { name: "Banco", opening_balance: "1000" });
  const { receivable } = (await s.agent("receivable_add", { client: "Editorial Cárabo", amount: "680", issued_date: day(-10), due_date: day(10) })).body;
  const sub = createSubscription({ merchant: "Cinemar", amount_cents: 1499, period: "monthly", next_charge_date: day(5) });
  installFakeSource([{ message_id: "<b@test>", from_name: "Imprenta Dosmares", from_address: "administracion@imprentadosmares.example", subject: "Factura F-2026/0918", ts: Date.parse(`${day(-2)}T10:00:00Z`) / 1000,
    text: `Hola:\n\nTe adjunto la factura de las pruebas de color. Son 145,20 euros, por transferencia, antes del ${long(19)}.\n\nGracias` }]);
  await engine.scanMail({ trigger: "test" });

  const by = (list, kind) => list.find((i) => i.id.startsWith(`ledger:${kind}:`));
  let now = await items();
  assert.deepEqual([by(now, "receivable").can, by(now, "renewal").can, by(now, "bill").can, by(now, "bill").fixed.es], [["move", "done"], ["move"], ["done"], "La fecha la pone quien envía la factura"]);

  const moved = await change({ action: "move", id: by(now, "receivable").id, start: day(20) });
  assert.deepEqual([moved.status, getReceivable(receivable.id).due_date, moved.body.undo.start], [200, day(20), day(10)]);
  await change(moved.body.undo);
  assert.equal(getReceivable(receivable.id).due_date, day(10));
  const early = await change({ action: "move", id: by(now, "receivable").id, start: day(-30) });
  assert.deepEqual([early.status, early.body.code], [409, "conflict"]);

  const paid = await change({ action: "done", id: by(now, "receivable").id });
  assert.equal(getReceivable(receivable.id).status, "paid");
  await change(paid.body.undo);
  assert.deepEqual([getReceivable(receivable.id).status, getReceivable(receivable.id).paid_date], ["pending", null]);

  const later = await change({ action: "move", id: by(now, "renewal").id, start: day(8) });
  assert.deepEqual([getSubscription(sub.id).next_charge_date, later.body.id], [day(8), `ledger:renewal:${sub.id}:${day(8)}`]);
  await change(later.body.undo);
  assert.equal(getSubscription(sub.id).next_charge_date, day(5));

  const settled = await change({ action: "done", id: by(now, "bill").id });
  assert.deepEqual([settled.status, listEntries({ limit: 5 }).items.map((e) => e.amount_cents)], [200, [-14520]], JSON.stringify(settled.body));
  now = await items();
  assert.equal(by(now, "bill"), undefined);
  await change(settled.body.undo);
  assert.deepEqual([listEntries({ limit: 5 }).items.length, !!by(await items(), "bill")], [0, true]);

  assert.equal((await change({ action: "move", id: by(await items(), "bill").id, start: day(3) })).body.code, "fixed");
  assert.equal((await change({ action: "done", id: "ledger:receivable:nada" })).status, 404);
});
