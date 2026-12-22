// A charge in dollars: the mail knows the shop, the bank knows the euros, and they are one movement.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { MAIL } from "./mail-fixtures.js";
import { installFakeSource, captureNotifications } from "./mail-helpers.js";
import * as engine from "../server/mail-engine.js";
import { db } from "../server/db.js";
import { listEntries } from "../server/entries.js";
import { createAccount } from "../server/accounts.js";

let s, sink, account;
const at = (day) => Date.parse(`${day}T10:00:00Z`) / 1000;
const mail = (n, amount, day, shop = "Example Cloud") => ({
  message_id: `<fx-${n}@test>`, subject: `Your receipt from ${shop}`, from_name: shop, from_address: "billing@examplecloud.test", ts: at(day),
  text: `Thanks for your payment.\n${shop} Pro – billed monthly\nAmount paid: $${amount}\nPaid on ${new Date(at(day) * 1000).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}\nInvoice #EC-${n}`,
});
const scan = (messages) => { installFakeSource(messages); return engine.scanMail({ trigger: "test" }); };
const bank = (...rows) => s.call("POST", "/api/imports/commit", { csv: ["fecha;concepto;importe", ...rows].join("\n"), account_id: account.id, filename: "banco.csv" });
const entries = () => listEntries({ limit: 100, order: "asc" }).items;

before(async () => { s = await bootServer(); sink = captureNotifications(); account = createAccount({ name: "Banco Ficticio", opening_balance: 100000 }); });
after(async () => { sink.restore(); await s.stop(); });
beforeEach(() => { for (const t of ["entries", "mail_messages", "subscriptions", "mail_runs", "notifications", "imports"]) db().exec(`DELETE FROM ${t}`); });

test("the statement gives the euros, whichever of the two comes first", async () => {
  await scan([mail(1, "20.00", "2026-10-06")]);
  const [waiting] = engine.reviewQueue();
  assert.deepEqual([waiting.foreign, waiting.account_currency, waiting.review_reasons], [true, "EUR", ["divisa USD, se apunta al llegar el extracto"]]);
  const out = await bank("08/10/2026;EXAMPLE CLOUD SAN FRANCISCO;-18,42", "08/10/2026;Panadería Sol;-3,10");
  assert.deepEqual([out.status, out.body.rows_added, out.body.matched_foreign], [201, 2, 1]);
  const [cloud, bread] = entries().sort((a, b) => a.amount_cents - b.amount_cents);
  assert.deepEqual([cloud.amount_cents, cloud.counterparty, cloud.date, cloud.source_ref], [-1842, "Example Cloud", "2026-10-08", "mail:<fx-1@test>"]);
  assert.match(cloud.note, /20,00 USD/);
  assert.equal(bread.counterparty, "Panadería Sol");
  assert.equal(engine.reviewQueue().length, 0);
  const kept = engine.getMail("<fx-1@test>");
  assert.deepEqual(db().prepare("SELECT merchant, amount_cents, currency, period FROM subscriptions").all().map((r) => ({ ...r })), [{ merchant: "Example Cloud", amount_cents: 2000, currency: "USD", period: "monthly" }]);
  assert.deepEqual([kept.state, kept.entry_id, kept.facts.rate, kept.facts.amount_cents], ["recorded", cloud.id, 0.921, 2000]);

  await bank("08/11/2026;EXAMPLE CLOUD SAN FRANCISCO;-18,51");
  const run = await scan([mail(2, "20.00", "2026-11-06")]);
  assert.deepEqual([run.review, run.recorded, entries().length], [0, 1, 3], "the bank came first: still one movement");
});

test("another purchase, two that could be it or a line already taken are left to the person", async () => {
  await scan([mail(3, "20.00", "2026-10-06")]);
  assert.equal((await bank("07/10/2026;EXAMPLE CLOUD;-96,00")).body.matched_foreign, 0, "20 dollars are not 96 euros");
  assert.equal((await bank("07/10/2026;EXAMPLE CLOUD;-18,40", "09/10/2026;EXAMPLE CLOUD;-18,60")).body.matched_foreign, 0);
  assert.equal(engine.reviewQueue().length, 1);
  assert.equal((await bank("10/10/2026;COMPRA 20,00 USD PAGO TARJETA;-18,55")).body.matched_foreign, 1, "the line that repeats the dollars is it");
  await scan([mail(4, "20.00", "2026-10-07", "Example Cloud")]);
  assert.equal(engine.getMail("<fx-4@test>").state, "review", "two lines of the same shop are left");
});

test("dollars are never recorded as euros: accepting asks for what the bank charged", async () => {
  await scan([mail(5, "20.00", "2026-10-06")]);
  const refused = await s.call("POST", "/api/mail/accept", { message_id: "<fx-5@test>" });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /20,00 USD.*EUR/);
  assert.equal(entries().length, 0);
  const done = await s.call("POST", "/api/mail/accept", { message_id: "<fx-5@test>", amount: "18,42" });
  assert.deepEqual([done.status, entries()[0].amount_cents], [200, -1842]);
  assert.equal(engine.presentMail(engine.getMail("<fx-5@test>")).currency, "EUR");
});

test("undoing the import takes back the movement and the mail waits again", async () => {
  await scan([mail(6, "20.00", "2026-10-06")]);
  await bank("08/10/2026;EXAMPLE CLOUD;-18,42");
  const { steps } = (await s.call("GET", "/api/undo")).body;
  const undone = await s.call("POST", "/api/undo", { id: steps[0].id });
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.deepEqual([entries().length, engine.getMail("<fx-6@test>").state], [0, "review"]);
});

test("a subscription in dollars counts in the days ahead for what the bank took the last time", async () => {
  const { cashLine } = await import("../server/cash.js");
  const { createSubscription } = await import("../server/subscriptions.js");
  const { today, addDays } = await import("../server/dates.js");
  const sub = createSubscription({ merchant: "Example Cloud", amount_cents: 2000, currency: "USD", period: "monthly", next_charge_date: addDays(today(), 5) });
  const lines = async () => (await cashLine({ days: 30 })).events.filter((l) => l.source === sub.id);
  assert.deepEqual(await lines(), [], "nothing is made up while the bank has not said it");
  await s.agent("add_entry", { amount: "-18,42", date: addDays(today(), -25), counterparty: "Example Cloud", account: "Banco Ficticio" });
  const [charge] = await lines();
  assert.deepEqual([charge.amount_cents, charge.estimated, charge.date], [-1842, true, addDays(today(), 5)]);
});
