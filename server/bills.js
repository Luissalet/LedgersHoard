// Bills a mail asks to pay and nobody has charged yet: «Factura F-0918, por transferencia, antes del 10 de enero». They are
// not movements. Each one waits with its day, counts in the cash line, and closes by itself when a movement pays it.
import { db, getSetting } from "./db.js";
import { addDays, daysBetween, today as todayLocal } from "./dates.js";
import { merchantMatches } from "./mail-match.js";

export const UNPAID = "unpaid";
const PAID_AFTER = 60;                   // a movement up to these many days after the due date may still be its payment
const FORGET_AFTER = 120;                // a bill nobody has paid in this long stops asking

const row = (r) => (r ? { ...r, facts: JSON.parse(r.facts || "{}") } : null);
const all = (where, ...params) => db().prepare(`SELECT * FROM mail_messages WHERE kind = 'bill' AND ${where} ORDER BY json_extract(facts, '$.due_date'), ts`).all(...params).map(row);
const save = (r, patch) => {
  const next = { ...r, ...patch };
  db().prepare("UPDATE mail_messages SET state = ?, facts = ?, entry_id = ? WHERE message_id = ?").run(next.state, JSON.stringify(next.facts), next.entry_id ?? null, r.message_id);
  return next;
};
/** By their number when both say it: two invoices of one shop may ask for the same amount on the same day. */
const sameBill = (a, b) => (a.order_ref && b.order_ref ? a.order_ref === b.order_ref
  : a.amount_cents != null && a.amount_cents === b.amount_cents && Math.abs(daysBetween(a.due_date, b.due_date)) <= 10);

/** An earlier mail about the same bill: a reminder is not another bill. */
export function knownBill(facts, message_id) {
  return all("message_id <> ?", message_id).find((r) => !r.facts.same_bill_as && r.facts.merchant_key === facts.merchant_key && sameBill(r.facts, facts)) || null;
}

/** What a reminder adds: the amount the first mail left in its attachment, or another day. */
export function completeBill(bill, facts) {
  return save(bill, { facts: { ...bill.facts, amount_cents: facts.amount_cents ?? bill.facts.amount_cents, currency: facts.currency || bill.facts.currency, due_date: facts.due_date || bill.facts.due_date } });
}

/** The movement that pays it: its amount and its merchant (or its number in the note), from the mail to some weeks after the day.
 *  One that already paid another bill does not pay this one too. */
function paymentOf(bill) {
  const { amount_cents, merchant, due_date, order_ref, mail_date } = bill.facts;
  if (amount_cents == null || !merchant) return null;
  const rows = db().prepare("SELECT id, counterparty, note FROM entries WHERE amount_cents = ? AND date BETWEEN ? AND ? AND transfer_id IS NULL AND id NOT IN (SELECT entry_id FROM mail_messages "
    + "WHERE kind = 'bill' AND entry_id IS NOT NULL AND message_id <> ? AND json_extract(facts, '$.same_bill_as') IS NULL) ORDER BY date")
    .all(-amount_cents, addDays(mail_date || bill.ts.slice(0, 10), -3), addDays(due_date, PAID_AFTER), bill.message_id);
  return rows.find((e) => merchantMatches(merchant, e.counterparty) || (order_ref && `${e.counterparty} ${e.note}`.toUpperCase().includes(order_ref))) || null;
}

/** Bills whose payment is in the ledger close; one whose payment was deleted asks again. */
export function settleBills() {
  for (const bill of all("state = 'duplicate' AND entry_id IS NOT NULL AND entry_id NOT IN (SELECT id FROM entries) AND json_extract(facts, '$.same_bill_as') IS NULL")) {
    const { duplicate_of: _of, duplicate_reason: _why, ...facts } = bill.facts;
    save(bill, { state: UNPAID, entry_id: null, facts });
  }
  const papers = getSetting("cash.papers", null)?.items || [];
  for (let bill of all("state = ?", UNPAID)) {
    // the amount was in the attachment and Kafka has read it
    const paper = bill.facts.amount_cents == null && papers.find((p) => Math.abs(daysBetween(p.date, bill.facts.due_date)) <= 3 && [p.issuer, p.title].some((n) => n && merchantMatches(bill.facts.merchant, n)));
    if (paper) bill = completeBill(bill, { amount_cents: paper.amount_cents, currency: paper.currency });
    const entry = paymentOf(bill);
    if (entry) save(bill, { state: "duplicate", entry_id: entry.id, facts: { ...bill.facts, duplicate_of: entry.id, duplicate_reason: "pagada" } });
  }
}

/** The same bill already filed in Kafka: the paper tells it better (the day, the document, how to pay). A paper tells one bill, so
 *  it leaves the list. */
export function filedAsPaper(facts, papers) {
  const at = facts.amount_cents == null ? -1 : papers.findIndex((p) => p.amount_cents === facts.amount_cents && Math.abs(daysBetween(p.date, facts.due_date)) <= 20
    && [p.issuer, p.title].some((name) => name && (merchantMatches(facts.merchant, name) || merchantMatches(name, facts.merchant))));
  if (at >= 0) papers.splice(at, 1);
  return at >= 0;
}

/** Bills still to be paid, the first day first. */
export function unpaidBills({ today = todayLocal() } = {}) {
  settleBills();
  return all("state = ?", UNPAID).filter((r) => r.facts.due_date >= addDays(today, -FORGET_AFTER));
}
