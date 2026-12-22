// Cobros: invoices issued to clients and the notices that chase them. Each
// morning (the mail scheduler's daily hook, never a loop of its own) an
// overdue invoice gets the notice of its step: day 1 a plain reminder, day 7 a
// firmer one with the amount, the reference and how to pay, day 14 no mail to
// the client at all but a notification to the user with the client's whole
// history. One notice per step and invoice (unique index), so running the check
// twice adds nothing. Texts come from sober Spanish templates; when the family
// model is available it rewrites them and the template stays as the fallback.
// A payment found in the ledger that matches a pending invoice is proposed, not
// booked: the user says yes and the invoice is marked paid.
import { z } from "zod";
import { db, uid, now, getSetting, setSetting, transaction } from "./db.js";
import { today as todayLocal, parseDate, daysBetween } from "./dates.js";
import { formatCents, parseAmount } from "./money.js";
import { notify } from "./notifications.js";
import { appLink } from "./family.js";
import { merchantMatches } from "./mail-match.js";
import { fold } from "./hoard-commons/text.js";
import { filterReceivables } from "./receivable-search.js";
import { chat } from "./hoard-link.js";
import { mailSend } from "./hoard-commons/fam-services.js";

const fail = (message, status = 400, extra = {}) => { throw Object.assign(new Error(message), { status, ...extra }); };
const money = (cents, currency = "EUR") => formatCents(cents, currency === "EUR" ? "€" : currency);

/** Stored states; "overdue" is derived from the due date, never stored. */
export const STORED_STATUSES = ["pending", "paid", "paused"];
export const STATUSES = ["pending", "overdue", "paid", "paused"];
export const TONES = ["sobrio", "cercano", "formal"];
export const STEP_LABEL = { 0: "Agradecimiento", 1: "Aviso 1", 2: "Aviso 2", 3: "Aviso al usuario" };

// ---------------------------------------------------------------- settings
export const RECEIVABLE_KEYS = {
  step1_days: ["receivables.step1_days", 1],
  step2_days: ["receivables.step2_days", 7],
  escalate_days: ["receivables.escalate_days", 14],
  tone: ["receivables.tone", "sobrio"],
  auto_draft: ["receivables.auto_draft", 1],
  auto_send: ["receivables.auto_send", 0],
  use_model: ["receivables.use_model", 1],
  signature: ["receivables.signature", ""],
};

const flag = z.union([z.boolean(), z.number().int().min(0).max(1)]).transform((v) => (v === true || v === 1 ? 1 : 0));

export const settingsPatch = z.object({
  step1_days: z.number().int().min(0).max(60),
  step2_days: z.number().int().min(1).max(120),
  escalate_days: z.number().int().min(2).max(365),
  tone: z.enum(TONES),
  auto_draft: flag,
  auto_send: flag,
  use_model: flag,
  signature: z.string().trim().max(120),
}).partial().strict();

export function receivableSettings() {
  const out = {};
  for (const [name, [key, fallback]] of Object.entries(RECEIVABLE_KEYS)) out[name] = getSetting(key, fallback);
  out.auto_draft = Boolean(Number(out.auto_draft));
  out.auto_send = Boolean(Number(out.auto_send));
  out.use_model = Boolean(Number(out.use_model));
  return out;
}

export function updateReceivableSettings(patch) {
  const data = settingsPatch.parse(patch || {});
  const next = { ...receivableSettings(), ...data };
  if (!(next.step1_days < next.step2_days && next.step2_days < next.escalate_days)) {
    fail("Los plazos tienen que ir en orden: primer aviso < segundo aviso < aviso al usuario.");
  }
  for (const [name, value] of Object.entries(data)) setSetting(RECEIVABLE_KEYS[name][0], value);
  return receivableSettings();
}

// ---------------------------------------------------------------- rows
const row = (r) => (r ? { ...r } : null);

/** Days past the due date (negative: still to come), null without a due date. */
const overdueDays = (r, today) => daysBetween(r.due_date, today);

function receivableAddress(id) {
  const encoded = encodeURIComponent(id);
  return { uri: `hoard://ledger/receivable/${encoded}`, path: `#/cobros?receivable=${encoded}` };
}

export function present(r, { today = todayLocal() } = {}) {
  if (!r) return null;
  const days = overdueDays(r, today);
  const status = r.status === "pending" && days !== null && days > 0 ? "overdue" : r.status;
  const notices = db().prepare("SELECT state, step, ts FROM receivable_notices WHERE receivable_id = ? ORDER BY step").all(r.id);
  return {
    ...r,
    amount: money(r.amount_cents, r.currency),
    paid_cents: r.amount_cents - r.remaining_cents,
    paid_amount: money(r.amount_cents - r.remaining_cents, r.currency),
    remaining_amount: money(r.remaining_cents, r.currency),
    ...receivableAddress(r.id),
    status,
    days_overdue: r.status === "paid" ? 0 : Math.max(0, days ?? 0),
    days_to_due: Math.max(0, -(days ?? 0)),
    notices_count: notices.length,
    drafts_count: notices.filter((n) => n.state === "draft").length,
    last_notice: notices.length ? notices[notices.length - 1] : null,
  };
}

export function outstandingReceivableLines({ currency, from = null, to }) {
  const rows = db().prepare(`
    SELECT id, client, reference, due_date, remaining_cents FROM receivable_balances
    WHERE status = 'pending' AND currency = ? AND remaining_cents > 0
      AND due_date <= ? AND (? IS NULL OR due_date >= ?)
    ORDER BY due_date, client, id`
  ).all(currency, to, from, from);
  return rows.map(({ id, client, reference, due_date, remaining_cents }) => ({
    kind: "receivable", source: id, label: client, reference, date: due_date, currency,
    amount_cents: remaining_cents, ...receivableAddress(id),
  }));
}

export function getReceivable(id) {
  return row(db().prepare("SELECT * FROM receivable_balances WHERE id = ?").get(String(id || "")));
}

export function getNotice(id) {
  return row(db().prepare("SELECT * FROM receivable_notices WHERE id = ?").get(String(id || "")));
}

const presentNotice = (n) => (n ? { ...n, step_label: STEP_LABEL[n.step] || `Paso ${n.step}` } : null);

const CURRENCY_MISMATCH = "currency_mismatch";
const currencyMismatchReason = (language) => language === "en"
  ? "The payment currency does not match the invoice currency."
  : "La divisa del ingreso no coincide con la de la factura.";

function proposalCompatibility(entryCurrency, invoiceCurrency, language) {
  const mismatch = entryCurrency !== invoiceCurrency;
  return {
    incompatibility: mismatch ? CURRENCY_MISMATCH : null,
    incompatibility_reason: mismatch ? currencyMismatchReason(language) : null,
  };
}

/** One invoice with its notice timeline and the payments waiting for a yes. */
export function receivableDetail(id, { today = todayLocal(), language } = {}) {
  const r = getReceivable(id) || fail("No existe esa factura.", 404);
  const notices = db().prepare("SELECT * FROM receivable_notices WHERE receivable_id = ? ORDER BY step, ts").all(r.id).map(presentNotice);
  const proposals = db().prepare(
    `SELECT p.*, e.date, e.amount_cents, e.counterparty, e.note, a.currency AS entry_currency
     FROM receivable_proposals p JOIN entries e ON e.id = p.entry_id JOIN accounts a ON a.id = e.account_id
     WHERE p.receivable_id = ? ORDER BY p.created_at DESC`,
  ).all(r.id).map((p) => ({
    ...p, amount: money(p.amount_cents, p.entry_currency), ...proposalCompatibility(p.entry_currency, r.currency, language),
  }));
  const payments = db().prepare(
    `SELECT p.*, e.counterparty, a.name AS account FROM receivable_payments p
     LEFT JOIN entries e ON e.id = p.entry_id LEFT JOIN accounts a ON a.id = e.account_id
     WHERE p.receivable_id = ? ORDER BY p.date DESC, p.id`,
  ).all(r.id).map((payment) => presentPayment(payment, r.currency));
  return { receivable: present(r, { today }), notices, proposals, payments };
}

export function listReceivables({ status = null, q = "", sort = "due_date", order = "asc", today = todayLocal() } = {}) {
  const rows = db().prepare("SELECT * FROM receivable_balances ORDER BY due_date, client").all().map((r) => present(r, { today }));
  const items = filterReceivables(rows, { status, q });
  const key = { due_date: "due_date", client: "client", amount: "amount_cents", days: "days_overdue", status: "status", issued: "issued_date" }[sort] || "due_date";
  const dir = order === "desc" ? -1 : 1;
  items.sort((a, b) => {
    const x = a[key], y = b[key];
    const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "es");
    return cmp * dir || String(a.client).localeCompare(String(b.client), "es");
  });
  return items;
}

/** Totals for the screen: what is pending, what is overdue and what was collected this month. */
export function receivablesSummary({ today = todayLocal() } = {}) {
  const items = listReceivables({ today });
  const month = today.slice(0, 7);
  const outstanding = (list) => list.reduce((n, r) => n + r.remaining_cents, 0);
  const linkedThisMonth = db().prepare(
    "SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM receivable_payments WHERE substr(date, 1, 7) = ?",
  ).get(month).cents;
  const pending = items.filter((r) => r.status === "pending");
  const overdue = items.filter((r) => r.status === "overdue");
  const paid = items.filter((r) => r.status === "paid" && String(r.paid_date || "").startsWith(month));
  const paused = items.filter((r) => r.status === "paused");
  const collected = paid.reduce((n, r) => n + r.amount_cents - r.linked_cents, linkedThisMonth);
  return {
    month,
    counts: { pending: pending.length, overdue: overdue.length, paid: paid.length, paused: paused.length, total: items.length },
    pending_cents: outstanding(pending), pending: money(outstanding(pending)),
    overdue_cents: outstanding(overdue), overdue: money(outstanding(overdue)),
    paid_cents: collected, paid: money(collected),
    paused_cents: outstanding(paused), paused: money(outstanding(paused)),
    drafts: db().prepare("SELECT COUNT(*) AS n FROM receivable_notices WHERE state = 'draft'").get().n,
    proposals: db().prepare("SELECT COUNT(*) AS n FROM receivable_proposals WHERE state = 'pending'").get().n,
  };
}

// ---------------------------------------------------------------- write
const text = (value, max) => String(value ?? "").trim().slice(0, max);

export const receivableInput = z.object({
  client: z.string().trim().min(1).max(120),
  email: z.string().trim().max(200).default(""),
  concept: z.string().trim().max(300).default(""),
  amount_cents: z.number().int().positive(),
  currency: z.string().trim().length(3).default("EUR"),
  issued_date: z.string().optional(),
  due_date: z.string(),
  reference: z.string().trim().max(80).default(""),
  notes: z.string().trim().max(2000).default(""),
  payment_link: z.string().trim().max(500).default(""),
  payment_terms: z.string().trim().max(2000).default(""),
});

const day = (value, name) => {
  const parsed = parseDate(String(value || ""));
  if (!parsed) fail(`Fecha no válida en ${name}: "${value}".`);
  return parsed;
};

export function createReceivable(input) {
  const data = receivableInput.parse(input || {});
  const issued = data.issued_date ? day(data.issued_date, "issued_date") : todayLocal();
  const due = day(data.due_date, "due_date");
  if (due < issued) fail("El vencimiento no puede ser anterior a la fecha de emisión.");
  const id = uid();
  const ts = now();
  db().prepare(
    `INSERT INTO receivables (id, client, email, concept, amount_cents, currency, issued_date, due_date, status, reference, notes,
       payment_link, payment_terms, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
  ).run(id, text(data.client, 120), text(data.email, 200), text(data.concept, 300), data.amount_cents, data.currency.toUpperCase(),
    issued, due, text(data.reference, 80), text(data.notes, 2000), text(data.payment_link, 500), text(data.payment_terms, 2000), ts, ts);
  return getReceivable(id);
}

export const receivablePatch = z.object({
  client: z.string().trim().min(1).max(120),
  email: z.string().trim().max(200),
  concept: z.string().trim().max(300),
  amount_cents: z.number().int().positive(),
  currency: z.string().trim().length(3),
  issued_date: z.string(),
  due_date: z.string(),
  reference: z.string().trim().max(80),
  notes: z.string().trim().max(2000),
  payment_link: z.string().trim().max(500),
  payment_terms: z.string().trim().max(2000),
  status: z.enum(STORED_STATUSES),
}).partial().strict();

export function updateReceivable(id, patch) {
  const current = getReceivable(id) || fail("No existe esa factura.", 404);
  const data = receivablePatch.parse(patch || {});
  if (!Object.keys(data).length) fail("No hay nada que cambiar.");
  const next = { ...current, ...data };
  if (data.issued_date) next.issued_date = day(data.issued_date, "issued_date");
  if (data.due_date) next.due_date = day(data.due_date, "due_date");
  if (next.due_date < next.issued_date) fail("El vencimiento no puede ser anterior a la fecha de emisión.");
  if (data.currency) next.currency = data.currency.toUpperCase();
  if (current.linked_cents > 0) {
    if (next.amount_cents < current.linked_cents) fail("El importe de la factura es inferior a los abonos vinculados.");
    if (next.currency !== current.currency) fail("Los abonos vinculados están en la divisa actual de la factura.");
  }
  transaction(() => {
    db().prepare(
      `UPDATE receivables SET client = ?, email = ?, concept = ?, amount_cents = ?, currency = ?, issued_date = ?, due_date = ?,
        status = ?, reference = ?, notes = ?, payment_link = ?, payment_terms = ?, updated_at = ? WHERE id = ?`,
    ).run(next.client, next.email, next.concept, next.amount_cents, next.currency, next.issued_date, next.due_date, next.status,
      next.reference, next.notes, next.payment_link, next.payment_terms, now(), current.id);
    if (next.status !== "paid" && next.amount_cents === current.linked_cents) {
      const last = db().prepare("SELECT date, entry_id FROM receivable_payments WHERE receivable_id = ? ORDER BY date DESC, id LIMIT 1").get(current.id);
      finishPayment(current.id, last.date, last.entry_id);
    } else if (current.status === "paid" && current.amount_cents === current.linked_cents && next.amount_cents > current.linked_cents) {
      db().prepare("UPDATE receivables SET status = 'pending', paid_date = NULL, paid_entry_id = NULL WHERE id = ?").run(current.id);
    }
  });
  return getReceivable(current.id);
}

/** Pause or resume the chase. A paused invoice is never checked and never reminded. */
export function pauseReceivable(id, paused = true) {
  const current = getReceivable(id) || fail("No existe esa factura.", 404);
  if (current.status === "paid") fail("Esa factura ya está cobrada.", 409);
  db().prepare("UPDATE receivables SET status = ?, updated_at = ? WHERE id = ?").run(paused ? "paused" : "pending", now(), current.id);
  return getReceivable(current.id);
}

/**
 * Mark an invoice as collected. Pending reminders are discarded: a paid invoice
 * is never chased. The entry that paid it is kept as a reference, not modified.
 */
export function markPaid(id, { date = null, entry_id = null } = {}) {
  const current = getReceivable(id) || fail("No existe esa factura.", 404);
  if (current.status === "paid") fail("Esa factura ya está marcada como cobrada.", 409);
  const paid = date ? day(date, "date") : todayLocal();
  transaction(() => {
    if (entry_id && receivablesForEntry(entry_id).length) fail("Ese ingreso ya está vinculado a una factura.", 409);
    finishPayment(current.id, paid, entry_id);
  });
  return getReceivable(current.id);
}

/** Back to pending: it was marked as collected by mistake. The payments linked to it stay. */
export function reopenReceivable(id) {
  const current = getReceivable(id) || fail("No existe esa factura.", 404);
  if (current.status === "paid") db().prepare("UPDATE receivables SET status = 'pending', paid_date = NULL, paid_entry_id = NULL, updated_at = ? WHERE id = ?").run(now(), id);
  return getReceivable(id);
}

function finishPayment(id, date, entryId = null) {
  db().prepare("UPDATE receivables SET status = 'paid', paid_date = ?, paid_entry_id = ?, updated_at = ? WHERE id = ?")
    .run(date, entryId, now(), id);
  db().prepare("UPDATE receivable_notices SET state = 'discarded' WHERE receivable_id = ? AND state = 'draft'").run(id);
  db().prepare(`UPDATE receivable_proposals SET state = CASE WHEN entry_id = ? THEN 'accepted' ELSE 'dismissed' END
    WHERE receivable_id = ? AND state = 'pending'`).run(entryId, id);
}

const openPayments = "FROM receivable_income e WHERE e.available_cents > 0";

const incomeForPayment = (entryId) => db().prepare("SELECT * FROM receivable_income WHERE id = ?").get(entryId);

function receivablesForEntry(entryId) {
  return db().prepare(`
    SELECT r.id, r.client, r.reference, r.currency, p.amount_cents
      FROM receivable_payments p JOIN receivables r ON r.id = p.receivable_id WHERE p.entry_id = ?
    UNION ALL
    SELECT r.id, r.client, r.reference, r.currency, NULL AS amount_cents FROM receivables r WHERE r.paid_entry_id = ?
      AND NOT EXISTS (SELECT 1 FROM receivable_payments p WHERE p.receivable_id = r.id AND p.entry_id = r.paid_entry_id)
    ORDER BY client, reference, id`
  ).all(entryId, entryId).map(({ id, client, reference, currency, amount_cents }) => ({
    id, client, reference, ...receivableAddress(id),
    amount_cents, amount: amount_cents === null ? null : money(amount_cents, currency),
  }));
}

const presentAvailableIncome = (income) => income ? {
  cents: income.available_cents, amount: money(income.available_cents, income.currency),
} : null;

export function receivableLinksForEntry(entryId) {
  const receivables = receivablesForEntry(entryId);
  const { amount_cents, amount, ...first } = receivables[0] || {};
  return {
    receivable: receivables.length ? first : null, receivables,
    receivable_available: presentAvailableIncome(incomeForPayment(entryId)),
  };
}

export function receivableCandidatesForIncome(entryId, q = "") {
  const income = incomeForPayment(entryId);
  const available = presentAvailableIncome(income);
  if (!available?.cents) return { available, items: [] };
  const rows = db().prepare(`
    SELECT r.* FROM receivable_balances r
    WHERE r.currency = ? AND r.remaining_cents > 0
      AND NOT EXISTS (SELECT 1 FROM receivable_payments p WHERE p.entry_id = ? AND p.receivable_id = r.id)
    ORDER BY r.remaining_cents = ? DESC, r.due_date, r.client, r.reference, r.id`
  ).all(income.currency, income.id, income.available_cents);
  const items = filterReceivables(rows, { q }).slice(0, 30)
    .map(({ id, client, concept, reference, due_date, currency, remaining_cents }) => {
      const amount_cents = Math.min(remaining_cents, available.cents);
      return {
        id, client, concept, reference, due_date, currency, remaining_cents,
        remaining_amount: money(remaining_cents, currency), amount_cents, amount: money(amount_cents, currency),
        ...receivableAddress(id),
      };
    });
  return { available, items };
}

function presentPayment(payment, currency) {
  return {
    ...payment,
    amount: money(payment.amount_cents, currency),
    uri: payment.entry_id ? `hoard://ledger/tx/${encodeURIComponent(payment.entry_id)}` : null,
    path: payment.entry_id ? `#/movimientos?tx=${encodeURIComponent(payment.entry_id)}` : null,
  };
}

export function receivablePaymentCandidates(id, q = "") {
  const r = getReceivable(id) || fail("No existe esa factura.", 404);
  if (!r.remaining_cents) return [];
  return db().prepare(
    `SELECT e.id AS entry_id, e.date, e.available_cents, MIN(e.available_cents, ?) AS amount_cents,
       e.counterparty, e.note, e.account
     ${openPayments} AND e.currency = ?
     AND NOT EXISTS (SELECT 1 FROM receivable_payments p WHERE p.entry_id = e.id AND p.receivable_id = ?)
     AND instr(lower(e.counterparty || ' ' || e.note || ' ' || e.account || ' ' || e.date), lower(?)) > 0
     ORDER BY e.date DESC, e.id LIMIT 30`,
  ).all(r.remaining_cents, r.currency, r.id, String(q).trim()).map((payment) => ({
    ...presentPayment(payment, r.currency), available_amount: money(payment.available_cents, r.currency),
  }));
}

export function recordReceivablePayment(id, entryId, { language, complete = false, amount_cents } = {}) {
  transaction(() => {
    const r = getReceivable(id) || fail("No existe esa factura.", 404);
    const matched = db().prepare("SELECT 1 FROM receivable_payments WHERE receivable_id = ? AND entry_id = ?").get(r.id, entryId);
    if (matched || r.paid_entry_id === entryId) return;
    const entry = incomeForPayment(entryId);
    if (!entry) {
      fail(language === "en" ? "This income is unavailable." : "Ese ingreso no está disponible.", 409);
    }
    if (entry.currency !== r.currency) fail(currencyMismatchReason(language), 409, { code: CURRENCY_MISMATCH });
    const applicable = Math.min(entry.available_cents, r.remaining_cents);
    const amount = amount_cents ?? applicable;
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > applicable || (complete && entry.available_cents !== r.remaining_cents)) {
      fail(language === "en" ? "The payment no longer fits the outstanding balance." : "El importe supera el saldo pendiente o el disponible del ingreso.", 409);
    }
    const remaining = r.remaining_cents - amount;
    db().prepare("INSERT INTO receivable_payments (id, receivable_id, entry_id, amount_cents, date) VALUES (?, ?, ?, ?, ?)")
      .run(uid(), r.id, entry.id, amount, entry.date);
    db().prepare(`UPDATE receivable_proposals SET state = CASE WHEN receivable_id = ? THEN 'accepted' ELSE 'dismissed' END
      WHERE entry_id = ? AND state = 'pending'`).run(r.id, entry.id);
    if (remaining === 0) {
      const last = db().prepare("SELECT MAX(date) AS date FROM receivable_payments WHERE receivable_id = ?").get(r.id);
      finishPayment(r.id, last.date, entry.id);
    } else {
      db().prepare("UPDATE receivables SET updated_at = ? WHERE id = ?").run(now(), r.id);
      db().prepare(`UPDATE receivable_proposals SET state = 'dismissed'
        WHERE receivable_id = ? AND state = 'pending' AND entry_id IN (SELECT id FROM receivable_income WHERE available_cents <> ?)`)
        .run(r.id, remaining);
    }
  });
  return receivableDetail(id, { language });
}

export function unlinkReceivablePayment(id, paymentId, { language } = {}) {
  transaction(() => {
    const invoice = getReceivable(id) || fail("No existe esa factura.", 404);
    const removed = db().prepare("DELETE FROM receivable_payments WHERE receivable_id = ? AND id = ?").run(invoice.id, paymentId);
    if (!removed.changes) return;
    if (invoice.status === "paid" && invoice.linked_cents === invoice.amount_cents) {
      db().prepare(`UPDATE receivables SET status = 'pending', paid_date = NULL, paid_entry_id = NULL, updated_at = ?
        WHERE id = ?`).run(now(), invoice.id);
      db().prepare(`UPDATE receivable_notices SET state = 'discarded'
        WHERE receivable_id = ? AND step = 0 AND state = 'draft'`).run(invoice.id);
    } else {
      db().prepare("UPDATE receivables SET updated_at = ? WHERE id = ?").run(now(), invoice.id);
    }
  });
  return receivableDetail(id, { language });
}

export function deleteReceivable(id) {
  const current = getReceivable(id) || fail("No existe esa factura.", 404);
  db().prepare("DELETE FROM receivables WHERE id = ?").run(current.id);
  return { ok: true, deleted: current.id };
}

// ---------------------------------------------------------------- templates
const TONE = {
  sobrio: { hello: (c) => `Hola ${c}:`, bye: "Gracias," },
  cercano: { hello: (c) => `Hola ${c},`, bye: "Un saludo," },
  formal: { hello: (c) => `Estimado/a ${c}:`, bye: "Atentamente," },
};

const payHint = (r) => {
  if (r.payment_link) return `puedes pagarla aquí: ${r.payment_link}`;
  if (r.payment_terms) return `así puedes pagarla: ${r.payment_terms}`;
  return "dime cuándo la vas a pagar y lo anoto";
};

const sign = (settings) => (settings.signature ? `\n${settings.signature}` : "");

/** The sober Spanish text of a step, before any model rewrites it. */
export function templateFor(r, step, days, settings = receivableSettings()) {
  const tone = TONE[settings.tone] || TONE.sobrio;
  const amount = money(step === 0 ? r.amount_cents : r.remaining_cents, r.currency);
  const partial = r.linked_cents > 0;
  const ref = r.reference || r.id.slice(0, 8);
  const concept = r.concept ? ` (${r.concept})` : "";
  if (step === 0) {
    return {
      subject: `Pago recibido · factura ${ref}`,
      body: `${tone.hello(r.client)}\n\nHe recibido el pago de ${amount} de la factura ${ref}${concept}. La doy por cobrada.\n\n${tone.bye}${sign(settings)}`,
    };
  }
  if (step === 1) {
    return {
      subject: `Factura ${ref} · vencimiento del ${r.due_date}`,
      body: `${tone.hello(r.client)}\n\nTe escribo por la factura ${ref}${concept}, ${partial ? `con ${amount} pendientes` : `de ${amount}`}, que venció el ${r.due_date}. `
        + `Han pasado ${days} ${days === 1 ? "día" : "días"} y ${partial ? "queda saldo por pagar" : "no consta el pago"}.\n\n`
        + `Si ya la has pagado, ignora este mensaje. Si no, ${payHint(r)}.\n\n${tone.bye}${sign(settings)}`,
    };
  }
  return {
    subject: `Factura ${ref} pendiente · ${amount}`,
    body: `${tone.hello(r.client)}\n\nLa factura ${ref}${concept}, ${partial ? `con ${amount} pendientes` : `de ${amount}`}, venció el ${r.due_date} y ${partial ? "queda por completar" : "sigue sin pagarse"}. `
      + `Hoy hace ${days} días.\n\nReferencia: ${ref}\nImporte: ${amount}\nVencimiento: ${r.due_date}\n\n`
      + `Cómo pagar: ${r.payment_terms || r.payment_link || "te paso los datos de pago si me los pides"}.\n\n`
      + `Si el pago ya está hecho, dime la fecha y la referencia para cuadrarlo.\n\n${tone.bye}${sign(settings)}`,
  };
}

// The model only rewrites the text: the facts it must keep are checked after.
let writer = null;
/** Tests (and a future local model) replace the drafting call. */
export const setDraftWriter = (fn) => { writer = fn; };

const MODEL_PROMPT = `Reescribe este aviso de cobro en castellano, sobrio y directo, sin frases hechas ni disculpas.
Conserva exactamente el importe, la referencia, las fechas y los datos de pago que aparecen. No añadas datos nuevos.
Devuelve solo el texto del correo, sin asunto y sin comentarios.`;

async function modelDraft({ receivable, step, days, template }) {
  const answer = await chat({
    messages: [
      { role: "system", content: MODEL_PROMPT },
      { role: "user", content: `Paso ${step}, ${days} días de retraso.\n\n${template.body}` },
    ],
    effort: "low", maxTokens: 700, temperature: 0.3, timeoutMs: 20000,
  });
  if (!answer?.ok || !String(answer.text || "").trim()) return null;
  return String(answer.text).trim().slice(0, 4000);
}

/** A draft for one step: the model's rewrite when it keeps the facts, else the template. */
async function draftFor(r, step, days, settings) {
  const template = templateFor(r, step, days, settings);
  if (!settings.use_model) return { ...template, source: "plantilla" };
  let body = null;
  try {
    body = writer ? await writer({ receivable: r, step, days, template, settings }) : await modelDraft({ receivable: r, step, days, template });
  } catch { body = null; }
  if (!body) return { ...template, source: "plantilla" };
  const amount = money(r.remaining_cents, r.currency);
  const ref = r.reference || r.id.slice(0, 8);
  const keepsFacts = body.includes(amount) && (!r.reference || body.includes(ref));
  if (!keepsFacts) return { ...template, source: "plantilla" };
  return { subject: template.subject, body, source: "modelo" };
}

// ---------------------------------------------------------------- the ladder
const hasNotice = (receivableId, step) => !!db().prepare("SELECT 1 FROM receivable_notices WHERE receivable_id = ? AND step = ?").get(receivableId, step);

function insertNotice({ receivable_id, step, channel, subject, body, state, sent_at = null, error = "" }) {
  const id = uid();
  const ts = now();
  const res = db().prepare(
    `INSERT OR IGNORE INTO receivable_notices (id, receivable_id, ts, step, channel, subject, body, state, sent_at, error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, receivable_id, ts, step, channel, subject, body, state, sent_at, error, ts);
  return res.changes ? getNotice(id) : null;
}

/** The client's whole file for the escalation: invoices, notices and days late. */
export function clientHistory(client, { today = todayLocal() } = {}) {
  const rows = db().prepare("SELECT * FROM receivable_balances WHERE client = ? COLLATE NOCASE ORDER BY due_date").all(String(client || ""));
  return rows.map((r) => {
    const notices = db().prepare("SELECT step, state, ts, sent_at FROM receivable_notices WHERE receivable_id = ? ORDER BY step").all(r.id);
    return {
      id: r.id, reference: r.reference, concept: r.concept, amount_cents: r.amount_cents, amount: money(r.amount_cents, r.currency),
      remaining_cents: r.remaining_cents, remaining_amount: money(r.remaining_cents, r.currency),
      issued_date: r.issued_date, due_date: r.due_date, status: r.status, days_overdue: Math.max(0, daysBetween(r.due_date, today) ?? 0),
      notices: notices.map((n) => ({ step: n.step, label: STEP_LABEL[n.step] || `Paso ${n.step}`, state: n.state, ts: n.ts, sent_at: n.sent_at })),
    };
  });
}

const historyText = (history) => history.map((h) => {
  const notices = h.notices.length ? h.notices.map((n) => `${n.label} (${n.state === "sent" ? "enviado" : n.state === "draft" ? "borrador" : "descartado"})`).join(", ") : "sin avisos";
  return `${h.reference || h.id.slice(0, 8)} · ${h.amount}${h.remaining_cents > 0 && h.remaining_cents < h.amount_cents ? ` (${h.remaining_amount} pendientes)` : ""} · vence ${h.due_date} · ${h.status === "paid" ? "cobrada" : `${h.days_overdue} días de retraso`} · ${notices}`;
}).join("\n");

/**
 * One pass of the ladder over every pending invoice. Returns what it prepared.
 * `drafts: false` only escalates (the scheduled run when auto_draft is off).
 */
export async function checkReceivables({ today = todayLocal(), settings = receivableSettings(), drafts = true } = {}) {
  const created = [];
  const escalated = [];
  const rows = db().prepare("SELECT * FROM receivable_balances WHERE status = 'pending' ORDER BY due_date").all();
  for (const r of rows) {
    const days = daysBetween(r.due_date, today);
    if (days === null || days < settings.step1_days) continue;
    const step = days >= settings.escalate_days ? 3 : days >= settings.step2_days ? 2 : 1;
    if (hasNotice(r.id, step)) continue;
    if (step === 3) {
      const before = clientHistory(r.client, { today });
      const notice = insertNotice({
        receivable_id: r.id, step: 3, channel: "internal", state: "sent", sent_at: now(),
        subject: `${r.client}: ${days} días de retraso`, body: historyText(before),
      });
      if (!notice) continue;
      // the notification carries the whole file, this escalation included
      const history = clientHistory(r.client, { today });
      await notify({
        kind: "receivables.escalated", severity: "high",
        title: `Cobro: ${r.client}, ${days} días de retraso`,
        body: `${money(r.remaining_cents, r.currency)} · ${r.reference || r.id.slice(0, 8)} · ${days} días de retraso. ${history.length} ${history.length === 1 ? "factura" : "facturas"} en su historial. Decide qué hacer.`,
        dedupe_key: `receivables:escalate:${r.id}`, event: "ledger.receivables.escalated",
        payload: { receivable_id: r.id, client: r.client, days, amount_cents: r.amount_cents, remaining_cents: r.remaining_cents, history },
        url: appLink("#/cobros?receivable=" + encodeURIComponent(r.id)),
      });
      escalated.push({ receivable_id: r.id, client: r.client, days, history });
      continue;
    }
    if (!drafts) continue;
    const draft = await draftFor(r, step, days, settings);
    const notice = insertNotice({ receivable_id: r.id, step, channel: "email", subject: draft.subject, body: draft.body, state: "draft" });
    if (!notice) continue;
    let delivery = null;
    if (settings.auto_send) {
      try { delivery = await sendNotice(notice.id, { settings }); }
      catch (error) {
        const reason = String(error?.message || error).slice(0, 200);
        db().prepare("UPDATE receivable_notices SET error = ? WHERE id = ?").run(reason, notice.id);
        delivery = { sent: false, error: reason };
      }
    }
    created.push({ notice: presentNotice(getNotice(notice.id)), receivable: present(r, { today }), source: draft.source,
      ...(delivery ? { delivery } : {}) });
  }
  return { ok: true, today, checked: rows.length, drafts: created, escalated };
}

// ---------------------------------------------------------------- notices
export function listDrafts() {
  const rows = db().prepare(
    `SELECT n.*, r.client, r.email, r.amount_cents, r.currency, r.reference, r.due_date FROM receivable_notices n
     JOIN receivables r ON r.id = n.receivable_id WHERE n.state = 'draft' ORDER BY n.ts DESC`,
  ).all();
  return rows.map((n) => ({ ...presentNotice(n), amount: money(n.amount_cents, n.currency) }));
}

export function updateNotice(id, patch) {
  if (sending.has(id)) fail("Ese aviso se está enviando.", 409);
  const notice = getNotice(id) || fail("No existe ese aviso.", 404);
  if (notice.state === "sent") fail("Ese aviso ya se envió: no se puede cambiar.", 409);
  const data = z.object({ subject: z.string().trim().max(300).optional(), body: z.string().trim().min(1).max(8000).optional() }).strict().parse(patch || {});
  if (!Object.keys(data).length) fail("No hay nada que cambiar.");
  db().prepare("UPDATE receivable_notices SET subject = ?, body = ? WHERE id = ?")
    .run(data.subject ?? notice.subject, data.body ?? notice.body, notice.id);
  return presentNotice(getNotice(notice.id));
}

export function discardNotice(id) {
  if (sending.has(id)) fail("Ese aviso se está enviando.", 409);
  const notice = getNotice(id) || fail("No existe ese aviso.", 404);
  if (notice.state === "sent") fail("Ese aviso ya se envió.", 409);
  db().prepare("UPDATE receivable_notices SET state = 'discarded' WHERE id = ?").run(notice.id);
  return presentNotice(getNotice(notice.id));
}

/**
 * Send one draft through the family's mail helper (the same one that reads the
 * mail). When it cannot send, the text comes back ready to copy and the notice
 * stays a draft with the reason.
 */
const sending = new Set();
export async function sendNotice(id, { sendMail = mailSend, settings = receivableSettings() } = {}) {
  if (sending.has(id)) fail("Ese aviso se está enviando.", 409);
  const notice = getNotice(id) || fail("No existe ese aviso.", 404);
  if (notice.state !== "draft") fail("Solo se puede enviar un borrador pendiente.", 409);
  const r = getReceivable(notice.receivable_id) || fail("La factura de ese aviso ya no existe.", 404);
  if (r.status === "paused" || (r.status === "paid" && notice.step !== 0)) fail("Esa factura está pausada o cobrada.", 409);
  if (!r.email) fail("La factura no tiene el correo del cliente: añádelo antes de enviar.", 400);
  const copy = { to: r.email, subject: notice.subject, body: notice.body };
  sending.add(id);
  try {
    let answer;
    try {
      answer = await sendMail([r.email], notice.subject, notice.body, { mode: "send", fromName: settings.signature || "" });
    } catch (error) {
      answer = { ok: false, error: String(error?.message || error).slice(0, 200) };
    }
    if (!answer?.ok || answer.state !== "sent" || answer.sent !== true) {
      const reason = String(answer?.error || "el correo no ha salido").slice(0, 200);
      db().prepare("UPDATE receivable_notices SET error = ? WHERE id = ?").run(reason, notice.id);
      return { sent: false, error: reason, copy, delivery: answer, notice: presentNotice(getNotice(notice.id)) };
    }
    db().prepare("UPDATE receivable_notices SET state = 'sent', sent_at = ?, error = '' WHERE id = ?").run(now(), notice.id);
    return { sent: true, copy, delivery: answer, notice: presentNotice(getNotice(notice.id)) };
  } finally { sending.delete(id); }
}

// ---------------------------------------------------------------- reconciliation
/**
 * A payment in the ledger that looks like a pending invoice: same amount and
 * currency, plus the client's name or invoice reference in the counterparty or note.
 * It is only proposed; nothing is marked paid until the user says so.
 */
export function proposeForEntry(entry, { today = todayLocal() } = {}) {
  if (!entry || !(entry.amount_cents > 0) || entry.transfer_id) return [];
  const available = incomeForPayment(entry.id)?.available_cents;
  if (!available) return [];
  const rows = db().prepare(
    `SELECT * FROM receivable_balances r WHERE status = 'pending' AND currency = (SELECT currency FROM accounts WHERE id = ?)
      AND NOT EXISTS (SELECT 1 FROM receivable_payments p WHERE p.entry_id = ? AND p.receivable_id = r.id)`,
  ).all(entry.account_id, entry.id);
  const hay = fold(`${entry.counterparty || ""} ${entry.note || ""}`);
  const made = [];
  for (const r of rows) {
    if (r.remaining_cents !== available) continue;
    const issued = daysBetween(r.issued_date, entry.date);
    if (issued === null || issued < -5) continue;                       // paid before it was issued
    const ref = fold(r.reference);
    const byRef = ref.length >= 3 && hay.includes(ref);
    const byClient = merchantMatches(r.client, entry.counterparty || "") || (!!r.client && hay.includes(fold(r.client)));
    if (!byRef && !byClient) continue;
    const reason = byRef ? "la referencia coincide" : "el remitente coincide";
    const id = uid();
    const res = db().prepare(
      "INSERT OR IGNORE INTO receivable_proposals (id, receivable_id, entry_id, reason, state, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
    ).run(id, r.id, entry.id, reason, now());
    if (res.changes) made.push({ id, receivable_id: r.id, entry_id: entry.id, reason, client: r.client, amount: money(r.remaining_cents, r.currency) });
  }
  return made;
}

/** Recent income with a balance that can still be reconciled. */
export function sweepPayments({ days = 45, today = todayLocal() } = {}) {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  const rows = db().prepare(
    `SELECT e.* ${openPayments} AND e.date >= ? ORDER BY e.date`,
  ).all(from);
  return rows.flatMap((e) => proposeForEntry(e, { today }));
}

export function listProposals({ language } = {}) {
  return db().prepare(
    `SELECT p.*, r.client, r.reference, r.remaining_cents AS receivable_cents, r.currency,
            e.date AS entry_date, e.counterparty, e.note, a.currency AS entry_currency
     FROM receivable_proposals p JOIN receivable_balances r ON r.id = p.receivable_id
     JOIN entries e ON e.id = p.entry_id JOIN accounts a ON a.id = e.account_id
     WHERE p.state = 'pending' ORDER BY p.created_at DESC`,
  ).all().map((p) => ({
    ...p, amount: money(p.receivable_cents, p.currency), ...proposalCompatibility(p.entry_currency, p.currency, language),
  }));
}

/**
 * The user accepts a found payment: the invoice is marked paid on the entry's
 * date and a short thank-you note is left as a draft.
 */
export async function acceptProposal(id, { settings = receivableSettings(), language } = {}) {
  const p = db().prepare("SELECT * FROM receivable_proposals WHERE id = ?").get(String(id || "")) || fail("No existe esa propuesta.", 404);
  if (p.state !== "pending") fail("Esa propuesta ya está resuelta.", 409);
  const r = getReceivable(p.receivable_id) || fail("La factura de esa propuesta ya no existe.", 404);
  const { receivable } = recordReceivablePayment(r.id, p.entry_id, { language, complete: true });
  const draft = templateFor(receivable, 0, 0, settings);
  const notice = insertNotice({ receivable_id: r.id, step: 0, channel: "email", subject: draft.subject, body: draft.body, state: "draft" })
    || db().prepare(`UPDATE receivable_notices SET state = 'draft', subject = ?, body = ?, error = '', ts = ?
      WHERE receivable_id = ? AND step = 0 AND state = 'discarded' RETURNING *`)
      .get(draft.subject, draft.body, now(), r.id);
  return { receivable, notice: presentNotice(notice), entry_id: p.entry_id };
}

export function dismissProposal(id) {
  const p = db().prepare("SELECT * FROM receivable_proposals WHERE id = ?").get(String(id || "")) || fail("No existe esa propuesta.", 404);
  if (p.state !== "pending") fail("Esa propuesta ya está resuelta.", 409);
  db().prepare("UPDATE receivable_proposals SET state = 'dismissed' WHERE id = ?").run(p.id);
  return { ok: true, id: p.id };
}

/** Tell the user about the payments that look like an invoice (once per proposal). */
export async function announceProposals(made) {
  for (const p of made) {
    await notify({
      kind: "receivables.payment_found", severity: "low",
      title: `Posible cobro de ${p.client}`,
      body: `${p.amount} · ${p.reason}. Confírmalo en Cobros.`,
      dedupe_key: `receivables:proposal:${p.id}`, event: "ledger.receivables.payment_found",
      payload: { proposal_id: p.id, receivable_id: p.receivable_id, entry_id: p.entry_id },
      url: appLink("#/cobros?receivable=" + encodeURIComponent(p.receivable_id)),
    });
  }
  return made.length;
}

/** The daily job: the ladder plus a look at the income already in the ledger. */
export async function dailyCheck({ today = todayLocal(), settings = receivableSettings() } = {}) {
  const found = sweepPayments({ today });
  const run = await checkReceivables({ today, settings, drafts: settings.auto_draft });
  await announceProposals(found);
  return { ...run, proposals: found.length };
}

/** Amount text ("1.234,56") to positive cents, for the API and the tools. */
export function amountToCents(value) {
  const cents = parseAmount(value);
  if (cents === null || cents === 0) fail(`Importe no reconocido: "${value}".`);
  return Math.abs(cents);
}
