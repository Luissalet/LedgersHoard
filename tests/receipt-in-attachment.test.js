// A receipt whose amount is only in its PDF: Ledger takes it from the paper Kafka filed of that very mail. Invented data.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { installFakeSource, captureNotifications } from "./mail-helpers.js";
import * as engine from "../server/mail-engine.js";
import { updateMailSettings } from "../server/mail-settings.js";
import { setFamilyApi } from "../server/family.js";
import { db } from "../server/db.js";
import { listEntries, createEntry } from "../server/entries.js";
import { createAccount } from "../server/accounts.js";
import { addDays, today } from "../server/dates.js";

let s, sink, account, asked;
const DAY = addDays(today(), -2);
const MAIL = { message_id: "<pdf-1@tienda.test>", subject: "Recibo de tu compra en Bazar Lunaria", from_name: "Bazar Lunaria", from_address: "recibos@bazarlunaria.test",
  text: "Hola:\n\nGracias por tu compra. Hemos recibido tu pago. Te adjuntamos el recibo en PDF.\n\nBazar Lunaria", ts: Date.parse(`${DAY}T10:00:00Z`) / 1000 };
const doc = (patch = {}) => ({ id: "d_1", title: "Recibo de Bazar Lunaria", kind: "receipt", issuer: "Bazar Lunaria", amount: 37.45, currency: "EUR", issue_date: DAY, ...patch });
const kafka = (docs, message_id = MAIL.message_id) => {
  asked = [];
  setFamilyApi({ call: async (app, tool, args) => {
    asked.push(`${app}.${tool}`);
    if (tool === "mail_list") return { ok: true, result: { mails: [{ message_id, doc_ids: docs.map((d) => d.id) }] } };
    if (tool === "doc_get") return { ok: true, result: { document: docs.find((d) => d.id === args.doc) } };
    return { ok: false, error: "not here" };
  } });
};
const scan = (messages = []) => { installFakeSource(messages); return engine.scanMail({ trigger: "test" }); };
const entries = () => listEntries({ limit: 50 }).items;

before(async () => { s = await bootServer(); sink = captureNotifications(); account = createAccount({ name: "Banco Ficticio", opening_balance: 100000 }); });
after(async () => { setFamilyApi(null); sink.restore(); await s.stop(); });
beforeEach(() => {
  for (const table of ["entries", "mail_messages", "subscriptions", "mail_runs", "notifications"]) db().exec(`DELETE FROM ${table}`);
  updateMailSettings({ account: "", auto_record: true, min_confidence: 70, review_above: 0, quiet_history: false });
});

test("the amount comes from the paper of that mail, once, with the paper on the movement", async () => {
  kafka([doc()], "<another@mail.test>");
  let out = await scan([MAIL]);
  assert.equal(out.review, 1);
  assert.match(engine.getMail(MAIL.message_id).facts.review_reasons.join(), /falta el importe/);
  kafka([doc()]);                                         // Kafka files it later
  out = await scan();
  assert.equal(out.recorded, 1);
  const [entry] = entries();
  assert.equal(entry.amount_cents, -3745);
  assert.equal(entry.date, DAY);
  assert.deepEqual(entry.docs.map((d) => d.ref), ["hoard://kafka/document/d_1"]);
  await scan();
  assert.equal(entries().length, 1);
  assert.deepEqual(asked, ["kafka.mail_list", "kafka.doc_get"]);   // nothing waits: Kafka is not asked again
});

test("two papers that disagree, or one that asks for no money, leave it to the person", async () => {
  kafka([doc(), doc({ id: "d_2", amount: 12 })]);
  await scan([MAIL]);
  assert.equal(entries().length, 0);
  kafka([doc({ kind: "warranty" })]);
  await scan();
  assert.equal(entries().length, 0);
  assert.equal(engine.getMail(MAIL.message_id).state, "review");
});

test("a payment the bank already brought is joined, not repeated", async () => {
  createEntry({ date: DAY, amount_cents: -3745, account_id: account.id, counterparty: "BAZAR LUNARIA" });
  kafka([doc()]);
  await scan([MAIL]);
  assert.equal(entries().length, 1);
  assert.equal(entries()[0].docs.length, 1);
  assert.equal(engine.getMail(MAIL.message_id).state, "duplicate");
});
