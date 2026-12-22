// Charges in another currency. The mail knows the shop and says «12.99 USD»; only the bank knows how many euros that was.
// The mail waits, and when the statement brings the charge the two become one movement: the bank's amount, the mail's shop.
import { db, now, transaction } from "./db.js";
import { addDays, daysBetween } from "./dates.js";
import { fold } from "./hoard-commons/text.js";
import { merchantMatches } from "./mail-match.js";

const BEFORE = 2, AFTER = 8;             // days the bank may take to show it
// euros one unit has been worth, generously: a charge outside them is another purchase
const WORTH = { USD: [0.7, 1.15], GBP: [1, 1.5], CHF: [0.8, 1.3], CAD: [0.5, 0.9], AUD: [0.45, 0.85], JPY: [0.004, 0.012], SEK: [0.07, 0.13], NOK: [0.07, 0.14], DKK: [0.12, 0.15], PLN: [0.18, 0.29], CZK: [0.03, 0.05] };

const read = (r) => ({ ...r, facts: JSON.parse(r.facts || "{}") });

/** Whether this charge is in a currency the account does not keep. */
export const isForeign = (facts, account) => !!(facts?.currency && account?.currency && facts.currency !== account.currency);

/** «COMPRA 12,99 USD»: the bank's own line repeats the amount of the mail. */
function saysIt(text, { amount_cents, currency }) {
  const numbers = String(text).match(/\d[\d.,]*\d|\d/g) || [];
  const cents = (n) => { const whole = n.replace(/[.,](?=\d{3}(?:\D|$))/g, "").replace(",", "."); return Math.round(Number(whole) * 100); };
  return fold(text).includes(currency.toLowerCase()) && numbers.some((n) => cents(n) === amount_cents);
}

function chargeOf({ kind, facts }) {
  const { amount_cents, currency, merchant, charge_date } = facts;
  if (!amount_cents || !currency || !charge_date) return null;
  const rows = db().prepare(`
    SELECT e.id, e.date, e.amount_cents, e.counterparty, e.note, a.currency FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE e.date BETWEEN ? AND ? AND e.amount_cents ${kind === "refund" ? ">" : "<"} 0 AND e.transfer_id IS NULL AND e.source IN ('import', 'manual') AND a.currency <> ?
      AND NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.entry_id = e.id)`).all(addDays(charge_date, -BEFORE), addDays(charge_date, AFTER), currency);
  const found = rows.map((e) => {
    const text = `${e.counterparty} ${e.note}`, rate = Math.abs(e.amount_cents) / amount_cents, [low, high] = (e.currency === "EUR" && WORTH[currency]) || [0, Infinity];
    const said = saysIt(text, facts), named = !!merchant && (merchantMatches(merchant, e.counterparty) || merchantMatches(merchant, e.note));
    return { ...e, rate, said, ok: rate >= low && rate <= high && (said || (named && high < Infinity)) };
  }).filter((e) => e.ok);
  const sure = found.filter((e) => e.said);
  if (sure.length) return sure.sort((a, b) => Math.abs(daysBetween(charge_date, a.date)) - Math.abs(daysBetween(charge_date, b.date)))[0];
  return found.length === 1 ? found[0] : null;       // two purchases in the same shop: the person says which
}

/** Join each waiting charge in another currency with its line of the bank. Gives back the pairs it made. */
export function joinForeign(categoryOf = () => null) {
  const waiting = db().prepare("SELECT * FROM mail_messages WHERE state = 'review' AND kind IN ('charge', 'refund') AND json_extract(facts, '$.currency') IS NOT NULL ORDER BY ts").all().map(read);
  const made = [];
  for (const mail of waiting) {
    const entry = chargeOf(mail);
    if (!entry) continue;
    const { facts } = mail, amount = `${(facts.amount_cents / 100).toLocaleString("es-ES", { minimumFractionDigits: 2 })} ${facts.currency}`;
    transaction(() => {
      db().prepare("UPDATE entries SET counterparty = ?, category_id = COALESCE(category_id, ?), note = ?, source_ref = COALESCE(source_ref, ?), updated_at = ? WHERE id = ?")
        .run(facts.merchant || entry.counterparty, categoryOf(facts), [entry.note, `Correo: ${amount}`].filter(Boolean).join(", ").slice(0, 2000), `mail:${mail.message_id}`, now(), entry.id);
      db().prepare("UPDATE mail_messages SET state = 'recorded', entry_id = ?, facts = ? WHERE message_id = ?")
        .run(entry.id, JSON.stringify({ ...facts, matched_bank: true, bank_amount_cents: Math.abs(entry.amount_cents), rate: Number(entry.rate.toFixed(4)), review_reasons: [] }), mail.message_id);
    });
    made.push({ mail, entry_id: entry.id });
  }
  return made;
}
