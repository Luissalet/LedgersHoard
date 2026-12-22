// A week of invented mail: a bill to pay and its reminder, a client who asks for an invoice, an order that ended up costing less.
import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { installFakeSource, captureNotifications } from "./mail-helpers.js";
import * as engine from "../server/mail-engine.js";
import { agendaItems } from "../server/agenda.js";
import { cashLine } from "../server/cash.js";
import { setFamilyApi } from "../server/family.js";
import { addDays, localDate } from "../server/dates.js";

const DAY = 86_400_000;
const NOW = Date.now();
const day = (n) => localDate(new Date(NOW + n * DAY));
const long = (n) => new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric" }).format(new Date(NOW + n * DAY));
const mail = (id, from, subject, text, daysAgo) => {
  const [, from_name, from_address] = /^(.*) <(.*)>$/.exec(from);
  return { message_id: `<${id}@test>`, from_name, from_address, subject, text, ts: Math.floor(NOW / 1000) - daysAgo * 86_400 };
};
const PRINTER = "Imprenta Dosmares <administracion@imprentadosmares.example>";
const SHOP = "Ultramarinos Baró <pedidos@ultramarinosbaro.example>";

async function setup(t) {
  const s = await bootServer(); t.after(s.stop);
  const sink = captureNotifications(); t.after(() => sink.restore());
  setFamilyApi({ call: async () => ({ ok: false, error: "hub away" }) });
  const run = async (name, args = {}) => {
    const r = await fetch(`${s.base}/api/agent/call`, { method: "POST", headers: { "Content-Type": "application/json", authorization: `Bearer ${s.token}` }, body: JSON.stringify({ name, arguments: args }) });
    const body = await r.json(); assert.equal(r.status, 200, `${name}: ${JSON.stringify(body)}`); return body;
  };
  await run("upsert_account", { name: "Banco", opening_balance: "1000" });
  const scan = (...messages) => { installFakeSource(messages); return engine.scanMail({ trigger: "test" }); };
  const list = async () => (await run("list_entries", { limit: 50 })).items;
  return { ...s, sink, run, scan, list };
}
const bill = () => mail("bill", PRINTER, "Factura F-2026/0918", `Hola:\n\nTe adjunto la factura de las diez pruebas de color. El pago, por transferencia, antes del ${long(19)}.\n\nGracias`, 11);
const reminder = () => mail("reminder", PRINTER, "Recordatorio: factura F-2026/0918", `Hola:\n\nTe reenvío la factura F-2026/0918 por si se te pasó. Son 145,20 euros, antes del ${long(19)}.`, 1);

test("a bill to pay is not spent money: it waits with its day, and its reminder completes it", async (t) => {
  const s = await setup(t);
  const out = await s.scan(bill(), reminder());
  assert.deepEqual([out.recorded, out.review, out.bills, out.duplicates], [0, 0, 1, 1]);
  assert.deepEqual(await s.list(), []);
  const [one, ...rest] = (await s.run("mail_bills")).bills;
  assert.deepEqual([one.merchant, one.amount_cents, one.due_date, one.order_ref, rest.length], ["Imprenta Dosmares", 14520, day(19), "F-2026/0918", 0]);
  const cash = await cashLine({ days: 30 });
  assert.deepEqual(cash.events.map((e) => [e.kind, e.label, e.date, e.amount_cents]), [["bill", "Imprenta Dosmares", day(19), -14520]]);
  const item = agendaItems(day(0), day(30)).find((i) => i.id.startsWith("ledger:bill:"));
  assert.deepEqual([item.title, item.start], ["Pagar la factura: Imprenta Dosmares", day(19)]);
});

test("a bill closes when its payment enters the ledger, and asks again when that payment goes", async (t) => {
  const s = await setup(t);
  await s.scan(bill(), reminder());
  const { entry } = await s.run("add_entry", { amount: "-145,20", date: day(0), account: "Banco", counterparty: "TRANSF IMPRENTA DOSMARES" });
  assert.deepEqual((await s.run("mail_bills")).bills, []);
  await s.run("delete_entry", { id: entry.id });
  const [again] = (await s.run("mail_bills")).bills;
  const paid = await s.run("mail_accept", { message_id: again.message_id });
  assert.deepEqual([paid.entry.amount_cents, paid.entry.date], [-14520, day(0)]);
  assert.deepEqual((await s.run("mail_bills")).bills, []);
  await s.run("mail_undo", { message_id: again.message_id, confirm: true });
  assert.equal((await s.run("mail_bills")).bills.length, 1, "taking the payment back leaves the bill to pay");
  await s.run("mail_ignore", { message_id: again.message_id });
  await s.scan(mail("third", PRINTER, "Segundo recordatorio: factura F-2026/0918", `Siguen pendientes 145,20 euros. Paga antes del ${long(19)}, por favor.`, 0));
  assert.deepEqual((await s.run("mail_bills")).bills, [], "one that was dropped does not come back with the next reminder");
});

test("two invoices for the same amount are two, and one payment closes one", async (t) => {
  const s = await setup(t);
  const asks = (id, ref, daysAgo) => mail(id, PRINTER, `Factura ${ref}`, `Hola:\n\nTe adjunto la factura ${ref}. Son 60,00 euros, por transferencia, antes del ${long(19)}.\n\nGracias`, daysAgo);
  await s.scan(asks("one", "F-2026/0101", 5), asks("two", "F-2026/0102", 4), asks("again", "F-2026/0101", 1));
  assert.deepEqual((await s.run("mail_bills")).bills.map((b) => b.order_ref).sort(), ["F-2026/0101", "F-2026/0102"]);
  await s.run("add_entry", { amount: "-60", date: day(0), account: "Banco", counterparty: "Imprenta Dosmares" });
  assert.equal((await s.run("mail_bills")).bills.length, 1);
  await s.run("add_entry", { amount: "-60", date: day(0), account: "Banco", counterparty: "Imprenta Dosmares" });
  assert.deepEqual((await s.run("mail_bills")).bills, []);
});

test("a bill filed in Kafka is told once, by its paper", async (t) => {
  const s = await setup(t);
  await s.scan(bill(), reminder());
  setFamilyApi({ call: async () => ({ ok: true, result: { deadlines: [{ id: "dl_1", kind: "payment", title: "Pago de Imprenta Dosmares", date: day(19), amount: 145.2, doc_id: "d_1", document: { issuer: "Imprenta Dosmares" } }] } }) });
  const cash = await cashLine({ days: 30, papers: "fresh" });
  assert.deepEqual(cash.events.map((e) => e.kind), ["paper"]);
  assert.ok(!agendaItems(day(0), day(30)).some((i) => i.id.startsWith("ledger:bill:")));
});

test("the amount that was only in the attachment comes from the paper Kafka has read", async (t) => {
  const s = await setup(t);
  await s.scan(bill());
  assert.equal((await s.run("mail_bills")).bills[0].amount_cents, null);
  setFamilyApi({ call: async () => ({ ok: true, result: { deadlines: [{ id: "dl_1", kind: "payment", title: "Pago de Imprenta Dosmares", date: day(19), amount: 145.2, doc_id: "d_1", document: { issuer: "Imprenta Dosmares" } }] } }) });
  await cashLine({ days: 30, papers: "fresh" });
  assert.equal((await s.run("mail_bills")).bills[0].amount_cents, 14520);
  assert.deepEqual((await cashLine({ days: 30 })).events.map((e) => [e.kind, e.amount_cents]), [["paper", -14520]]);
});

test("a client who asks for my invoice is not a charge", async (t) => {
  const s = await setup(t);
  const out = await s.scan(mail("client", "Núria Vidal <nuria.vidal@editorialcarabo.example>", "Tu factura del anticipo",
    `Hola:\n\nPara poder pagarte el anticipo necesito tu factura, 1.200 euros más IVA y con la retención del 15 %, antes del ${long(7)}. Si me llega después, el pago pasa al mes que viene.\n\n¿Me la mandas esta semana?`, 3));
  assert.deepEqual([out.recorded, out.review, out.bills, out.ignored], [0, 0, undefined, 1]);
  assert.match(engine.listMail({})[0].reasons.join(" "), /te piden una factura tuya/);
});

test("an order that cost less in the end leaves one movement, with the final amount and its category", async (t) => {
  const s = await setup(t);
  const order = mail("order", SHOP, "Hemos recibido tu pedido 4471-2209", "Gracias por tu pedido 4471-2209.\n\n6 x Leche entera 1 L  5,94 €\nEspinacas frescas  1,89 €\nEnvío  3,90 €\nTotal  50,34 €\n\nPagado con la tarjeta terminada en 4410.", 2);
  const delivered = mail("final", SHOP, "Pedido 4471-2209 entregado", "Tu pedido 4471-2209 se ha entregado hoy.\n\nNo había espinacas: te devolvemos 1,89 € a la tarjeta. Importe final: 48,45 €.", 0);
  await s.scan(order, delivered);
  const [entry, ...rest] = await s.list();
  assert.deepEqual([entry.amount_cents, entry.category_name, rest.length], [-4845, "Comida", 0]);
  assert.match(entry.note, /antes, 50,34 €/);
});

test("the final amount does not touch a movement somebody has corrected", async (t) => {
  const s = await setup(t);
  await s.scan(mail("order", SHOP, "Hemos recibido tu pedido 4471-2209", "Gracias por tu pedido 4471-2209.\nTotal  50,34 €", 2));
  const [entry] = await s.list();
  await s.run("update_entry", { id: entry.id, amount: "-30" });
  await s.scan(mail("final", SHOP, "Pedido 4471-2209 entregado", "Tu pedido 4471-2209 se ha entregado. Importe final: 48,45 €.", 0));
  assert.equal((await s.list())[0].amount_cents, -3000);
});

test("a receipt with a day to return things is a charge, not a bill to pay", async (t) => {
  const s = await setup(t);
  const out = await s.scan(mail("receipt", "Bazar Oriente <hola@bazaroriente.example>", "Tu factura B-778812", `Aquí tienes la factura de tu pago con tarjeta.\nTotal: 42,00 €\nPuedes devolverlo antes del ${long(20)}.`, 1));
  assert.deepEqual([out.recorded + out.review, out.bills], [1, undefined]);
  assert.equal(addDays(day(0), 1), day(1));
});
