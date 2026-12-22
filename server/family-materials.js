// What Ledger holds, for the other apps (x-family.materials): movements, accounts, months, invoices, subscriptions and
// statement closings, with a preview and their exports. The other way round, an expense of any app comes in with expense_record.
import crypto from "node:crypto";
import { z } from "zod";
import { db } from "./db.js";
import { accountBalances, getAccount } from "./accounts.js";
import { getCategory, resolveCategory } from "./categories.js";
import { categoryByRule } from "./category-rules.js";
import { parseDate, thisMonth, addMonths, monthRange, today } from "./dates.js";
import { createEntry, getEntry, listEntries } from "./entries.js";
import { parseAmount, formatCents } from "./money.js";
import { getReceivable, listReceivables, present as presentReceivable } from "./receivables.js";
import { getSubscription, listSubscriptions, present as presentSubscription } from "./subscriptions.js";
import { listStatementClosings } from "./statement-closings.js";
import { getScenario, listScenarios, forecast } from "./forecast.js";
import * as reports from "./reports.js";
import { attachDoc, txFind } from "./tx-links.js";
import { merchantMatches } from "./mail-match.js";
import { fail, present, resolveAccountOrFail, resolveCategoryOrFail, tool } from "./agent-helpers.js";
import { installMaterials, thing, table, text, facts, content, data } from "./hoard-commons/materials.js";
import { buildIcs } from "./hoard-commons/ics.js";

const digest = (...parts) => crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);
const symbol = (currency) => (!currency || currency === "EUR" ? "€" : currency);
const money = (cents, currency) => formatCents(cents, symbol(currency));
const euros = (cents) => Math.round(cents) / 100;
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const dayText = (iso) => (iso ? `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${iso.slice(0, 4)}` : "");
const monthTitle = (month) => { const name = MONTHS[Number(month.slice(5)) - 1]; return `${name[0].toUpperCase()}${name.slice(1)} de ${month.slice(0, 4)}`; };
const csvCell = (v) => { const s = v === null || v === undefined ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const csv = (rows) => `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
const PERIOD = { monthly: "al mes", yearly: "al año", weekly: "a la semana", unknown: "" };
const RECUR = { monthly: "monthly", yearly: "yearly" };

const MOVEMENT_HEAD = ["Fecha", "Concepto", "Categoría", "Cuenta", "Importe", "Moneda", "Nota"];
const movementRow = (e, currency) => [e.date, e.counterparty, e.category_name ?? "", e.account_name, euros(e.amount_cents), currency, e.note];
const currencyOf = (accountId) => getAccount(accountId)?.currency ?? "EUR";

function movements(filter) {
  const currencies = new Map(accountBalances().map((a) => [a.id, a.currency]));
  return listEntries({ order: "desc", limit: 500, ...filter }).items.map((e) => movementRow(e, currencies.get(e.account_id) ?? "EUR"));
}

// ------------------------------------------------------------------ things
const txThing = (e) => thing("tx", e.id, e.counterparty || e.note || "Movimiento", {
  updated: e.updated_at, created: e.created_at, revision: digest(e.date, e.amount_cents, e.account_id, e.category_id, e.counterparty, e.note, e.tags),
  summary: [money(e.amount_cents, currencyOf(e.account_id)), dayText(e.date), e.category_name].filter(Boolean).join(", "),
});

function monthThing(month) {
  const row = db().prepare(`SELECT COUNT(*) AS n, MAX(updated_at) AS at, SUM(amount_cents) AS net, SUM(CASE WHEN amount_cents < 0 THEN amount_cents ELSE 0 END) AS out
    FROM entries WHERE date >= ? AND date <= ? AND transfer_id IS NULL`).get(`${month}-01`, `${month}-31`);
  return row.n ? thing("month", month, monthTitle(month), { updated: row.at, created: `${month}-01`, revision: digest(row.n, row.net, row.out, row.at),
    summary: `Gastos ${money(-row.out)}, ingresos ${money(row.net - row.out)}` }) : null;
}

const receivableThing = (r) => thing("receivable", r.id, `${r.client}${r.reference ? `, ${r.reference}` : ""}`, {
  updated: r.updated_at, created: r.created_at, revision: digest(r.client, r.amount_cents, r.remaining_cents, r.due_date, r.status, r.concept),
  summary: `${money(r.remaining_cents ?? r.amount_cents, r.currency)} ${r.status === "paid" ? "cobrados" : `vence el ${dayText(r.due_date)}`}` });

const subscriptionThing = (s) => thing("subscription", s.id, s.merchant, { updated: s.updated_at, created: s.created_at,
  revision: digest(s.amount_cents, s.period, s.status, s.next_charge_date), summary: `${money(s.amount_cents, s.currency)} ${PERIOD[s.period] ?? ""}`.trim() });

function accountThing(a) {
  const row = db().prepare("SELECT MAX(updated_at) AS at, COUNT(*) AS n FROM entries WHERE account_id = ?").get(a.id);
  return thing("account", a.id, a.name, { updated: row.at ?? a.created_at, created: a.created_at, revision: digest(a.balance, row.n, a.name), summary: `Saldo ${money(a.balance, a.currency)}` });
}

const closingThing = (c) => thing("statement-close", c.id, `${c.account_name}, cierre del ${dayText(c.at)}`, { updated: c.updated_at, created: c.created_at,
  revision: digest(c.statement_cents, c.period_from, c.at), summary: `Extracto ${money(c.statement_cents, c.currency)}` });

const scenarioThing = (s) => thing("scenario", s.id, s.name, { updated: s.created_at, created: s.created_at, revision: digest(s.lines ?? s), summary: `${s.lines?.length ?? 0} supuestos` });

function things(q) {
  const out = [];
  if (q.wants("tx")) {
    if (q.id) out.push(getEntry(q.id));
    else {
      const since = q.since ? q.since.toISOString() : "";
      const ids = db().prepare(`SELECT id FROM entries e WHERE updated_at >= ? AND transfer_id IS NULL ${q.text ? "AND (counterparty LIKE ? OR note LIKE ? OR tags LIKE ?)" : ""} ORDER BY updated_at DESC LIMIT ?`)
        .all(since, ...(q.text ? Array(3).fill(`%${q.text}%`) : []), q.limit);
      out.push(...ids.map((r) => getEntry(r.id)));
    }
    out.splice(0, out.length, ...out.filter(Boolean).map((e) => ({ ...txThing(e), ...(q.text ? { matched: true } : {}) })));
  }
  const mine = (list, make) => { for (const r of list) if (r && (!q.id || r.id === q.id)) out.push(make(r)); };
  if (q.wants("month")) for (const m of q.id ? [q.id] : Array.from({ length: 24 }, (_, i) => addMonths(thisMonth(), -i))) if (/^\d{4}-\d{2}$/.test(m)) { const t = monthThing(m); if (t) out.push(t); }
  if (q.wants("receivable")) mine(q.id ? [getReceivable(q.id)].map((r) => r && presentReceivable(r)) : (listReceivables()), receivableThing);
  if (q.wants("subscription")) mine(q.id ? [getSubscription(q.id)] : listSubscriptions().filter((s) => s.status !== "cancelled"), subscriptionThing);
  if (q.wants("account")) mine(accountBalances().filter((a) => q.id || !a.archived), accountThing);
  if (q.wants("statement-close")) mine(listStatementClosings().closings, closingThing);
  if (q.wants("scenario")) mine(q.id ? [getScenario(q.id)] : listScenarios().map((s) => getScenario(s.id)), scenarioThing);
  return out;
}

// ------------------------------------------------------------------ preview and exports
function monthTables(month) {
  const s = reports.summary(month);
  const spent = s.categories.filter((c) => c.kind === "expense" && c.spent > 0).sort((a, b) => b.spent - a.spent);
  return { s, rows: spent.map((c) => [c.name, euros(c.spent), c.budget == null ? "" : euros(c.budget)]) };
}

function monthMarkdown(month) {
  const { s, rows } = monthTables(month), previous = monthThing(addMonths(month, -1)) ? reports.summary(addMonths(month, -1)) : null;
  const top = listEntries({ ...monthRange(month), limit: 500 }).items.filter((e) => e.amount_cents < 0 && !e.transfer_id).sort((a, b) => a.amount_cents - b.amount_cents).slice(0, 5);
  const diff = previous ? s.expense - previous.expense : 0;
  return [`# ${monthTitle(month)}`, `Ingresos ${money(s.income)}, gastos ${money(Math.abs(s.expense))}, neto ${money(s.net)}.`
    + (previous ? ` ${Math.abs(diff) < 1 ? "Igual que" : `${money(Math.abs(Math.abs(s.expense) - Math.abs(previous.expense)))} ${Math.abs(s.expense) > Math.abs(previous.expense) ? "más" : "menos"} que`} en ${monthTitle(addMonths(month, -1)).toLowerCase()}.` : ""),
  "## Gasto por categoría", "| Categoría | Gasto | Presupuesto |\n| --- | ---: | ---: |\n" + rows.map(([n, v, b]) => `| ${n} | ${money(v * 100)} | ${b === "" ? "" : money(b * 100)} |`).join("\n"),
  "## Gastos mayores", top.map((e) => `- ${dayText(e.date)}: ${e.counterparty || "Sin concepto"}, ${money(-e.amount_cents)}`).join("\n")].join("\n\n") + "\n";
}

function forecastRows(id) {
  const f = forecast({ scenario_id: id, months: 12 });
  return [["Mes", "Saldo previsto"], ...f.rows.map((m) => [m.month, euros(m.balance ?? 0)])];
}

function preview(ref) {
  const { kind, id } = ref;
  if (kind === "tx") {
    const e = getEntry(id);
    if (!e) return null;
    return [facts([[["Importe", "Amount"], money(e.amount_cents, currencyOf(e.account_id))], [["Fecha", "Date"], dayText(e.date)], [["Concepto", "Payee"], e.counterparty],
      [["Categoría", "Category"], e.category_name ?? "Sin categoría"], [["Cuenta", "Account"], e.account_name], [["Nota", "Note"], e.note],
      [["Etiquetas", "Tags"], e.tags.join(", ")], [["Justificantes", "Documents"], e.docs.map((d) => d.label || d.ref).join(", ")]])];
  }
  if (kind === "month") {
    if (!/^\d{4}-\d{2}$/.test(id) || !monthThing(id)) return null;
    const { s, rows } = monthTables(id);
    return [table(["Categoría", "Gasto", "Presupuesto"], rows.map(([n, v, b]) => [n, money(v * 100), b === "" ? "" : money(b * 100)])),
      facts([[["Ingresos", "Income"], money(s.income)], [["Gastos", "Expenses"], money(Math.abs(s.expense))], [["Neto", "Net"], money(s.net)]])];
  }
  if (kind === "account") {
    const a = accountBalances().find((x) => x.id === id);
    if (!a) return null;
    const rows = movements({ account: id, limit: 50 });
    return [table(["Fecha", "Concepto", "Categoría", "Importe"], rows.map((r) => [r[0], r[1], r[2], money(r[4] * 100, a.currency)]), { total: listEntries({ account: id, limit: 1 }).total }),
      facts([[["Saldo", "Balance"], money(a.balance, a.currency)]])];
  }
  if (kind === "receivable") {
    const r = getReceivable(id) && presentReceivable(getReceivable(id));
    return r && [facts([[["Cliente", "Client"], r.client], [["Concepto", "Concept"], r.concept], [["Importe", "Amount"], r.amount], [["Queda por cobrar", "Left to collect"], r.remaining_amount],
      [["Vence", "Due"], dayText(r.due_date)], [["Referencia", "Reference"], r.reference], [["Retraso", "Overdue"], r.days_overdue ? `${r.days_overdue} días` : ""]])];
  }
  if (kind === "subscription") {
    const s = getSubscription(id) && presentSubscription(getSubscription(id));
    return s && [facts([[["Importe", "Amount"], `${s.amount_text} ${PERIOD[s.period] ?? ""}`], [["Próximo cargo", "Next charge"], dayText(s.next_charge)], [["Al año", "Per year"], money(s.yearly_cents, s.currency)], [["Nota", "Note"], s.notes]])];
  }
  if (kind === "statement-close") {
    const c = listStatementClosings().closings.find((x) => x.id === id);
    if (!c) return null;
    const rows = movements({ account: c.account_id, from: c.period_from, to: c.at });
    return [table(["Fecha", "Concepto", "Importe"], rows.map((r) => [r[0], r[1], money(r[4] * 100, c.currency)]), { total: rows.length }), facts([[["Saldo del extracto", "Statement balance"], money(c.statement_cents, c.currency)]])];
  }
  if (kind === "scenario") {
    if (!getScenario(id)) return null;
    const [head, ...rows] = forecastRows(id);
    return [table(head, rows.map((r) => [r[0], money(r[1] * 100)]))];
  }
  return null;
}

const expenseOf = (fields) => ({ merchant: "", amount: 0, currency: "EUR", date: null, due: null, concept: "", ref: "", kind: "expense", ...fields });
const deadlineOf = (kind, id, title, date, amount, recurring = "none") => ({ title, date, kind: "payment", amount, recurring, state: "open", uri: `hoard://ledger/${kind}/${id}` });
const ics = (d) => buildIcs([{ id: d.uri, title: d.title, start: d.date, all_day: true, url: d.uri }], { name: d.title, now: `${d.date}T00:00:00Z` });

function material(ref, type) {
  const { kind, id } = ref;
  if (kind === "tx") {
    const e = getEntry(id);
    if (!e) return null;
    if (type === "table/csv") return content(csv([MOVEMENT_HEAD, movementRow(e, currencyOf(e.account_id))]));
    return data(expenseOf({ merchant: e.counterparty, amount: Math.abs(euros(e.amount_cents)), currency: currencyOf(e.account_id), date: e.date, concept: e.note || e.counterparty,
      kind: e.amount_cents < 0 ? "expense" : "income", category: e.category_name, account: e.account_name, tags: e.tags, documents: e.docs.map((d) => ({ uri: d.ref, title: d.label })) }));
  }
  if (kind === "month") {
    if (!/^\d{4}-\d{2}$/.test(id) || !monthThing(id)) return null;
    return type === "text/markdown" ? content(monthMarkdown(id)) : content(csv([["Categoría", "Gasto", "Presupuesto"], ...monthTables(id).rows]));
  }
  if (kind === "account") return getAccount(id) ? content(csv([MOVEMENT_HEAD, ...movements({ account: id, from: `${addMonths(thisMonth(), -11)}-01` })])) : null;
  if (kind === "receivable") {
    const r = getReceivable(id) && presentReceivable(getReceivable(id));
    if (!r) return null;
    const due = deadlineOf(kind, id, `Cobro de ${r.client}`, r.due_date, euros(r.remaining_cents));
    if (type === "deadline/ics") return content(ics(due));
    if (type === "deadline/json") return data(due);
    return data(expenseOf({ merchant: r.client, amount: euros(r.amount_cents), currency: r.currency, date: r.issued_date, due: r.due_date, concept: r.concept, ref: r.reference, kind: "income" }));
  }
  if (kind === "subscription") {
    const s = getSubscription(id) && presentSubscription(getSubscription(id));
    if (!s) return null;
    if (type.startsWith("deadline/")) {
      if (!s.next_charge) return null;
      const next = deadlineOf(kind, id, `Se renueva ${s.merchant}`, s.next_charge, euros(s.amount_cents), RECUR[s.period] ?? "none");
      return type === "deadline/ics" ? content(ics(next)) : data(next);
    }
    return data(expenseOf({ merchant: s.merchant, amount: euros(s.amount_cents), currency: s.currency, date: s.last_charge_date, due: s.next_charge, concept: s.merchant, kind: "subscription", period: s.period }));
  }
  if (kind === "statement-close") {
    const c = listStatementClosings().closings.find((x) => x.id === id);
    return c ? content(csv([MOVEMENT_HEAD, ...movements({ account: c.account_id, from: c.period_from, to: c.at })])) : null;
  }
  if (kind === "scenario") return getScenario(id) ? content(csv(forecastRows(id))) : null;
  return null;
}

export const installFamilyMaterials = (app) => installMaterials(app, { app: "ledger", things, preview, material });

// ------------------------------------------------------------------ an expense of any app
const first = (o, ...names) => { for (const n of names) if (o[n] !== undefined && o[n] !== null && o[n] !== "") return o[n]; return null; };

/** The account this merchant is usually paid from; null when there is no history and more than one account. */
function usualAccount(merchant) {
  if (!merchant) return null;
  return db().prepare(`SELECT e.counterparty AS name, e.account_id AS id, MAX(e.category_id) AS category, COUNT(*) AS n FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE a.archived = 0 AND e.transfer_id IS NULL AND e.counterparty != '' GROUP BY e.counterparty, e.account_id ORDER BY n DESC`).all()
    .find((r) => merchantMatches(merchant, r.name) || merchantMatches(r.name, merchant)) ?? null;
}

let found = () => {};
/** `fn(txId)` hears which movement an expense is about to be joined to: the record of what agents change needs it as it was. */
export const onFound = (fn) => { found = fn; };

/**
 * Record an expense that another app describes. It is written once: an expense already in the ledger (same paper, or same amount,
 * date and merchant, as the bank brings it) is linked to its paper instead of being repeated.
 */
export function recordExpense({ expense, account = "", category = "", source = "" }) {
  const item = typeof expense === "string" ? JSON.parse(expense) : expense;
  if (!item || typeof item !== "object" || Array.isArray(item)) fail("El gasto debe ser un objeto con importe, fecha y comercio.");
  const merchant = String(first(item, "merchant", "counterparty", "shop", "store", "client", "issuer", "title", "name") ?? "").trim().slice(0, 200);
  const cents = Math.abs(parseAmount(first(item, "amount", "total", "price", "paid") ?? "") ?? 0);
  if (!cents) fail("El gasto no dice su importe.");
  const income = item.kind === "income";
  const issued = parseDate(String(first(item, "date", "purchased_at", "ordered_at", "issue_date") ?? "").slice(0, 10));
  const date = parseDate(String(first(item, "due", "paid_at") ?? "").slice(0, 10)) || issued || today();
  const paper = item.document?.uri ? { ref: item.document.uri, label: item.document.title ?? "" } : /^hoard:\/\/(?!ledger\/)/.test(source) ? { ref: source, label: String(first(item, "concept", "title") ?? merchant) } : null;
  const link = (id) => (paper ? attachDoc(id, paper.ref, paper.label) : null);
  if (paper) {
    const had = db().prepare("SELECT id FROM entries WHERE docs LIKE ? LIMIT 1").get(`%${JSON.stringify(paper.ref).slice(1, -1)}%`);
    if (had) return { action: "already", tx_id: had.id, entry: present(getEntry(had.id)) };
  }
  if (!income) {
    const near = [date, issued].filter(Boolean).flatMap((d) => txFind({ amount: euros(cents), date: d, merchant, days: 5, currency: item.currency ?? "" }).matches);
    const strong = [...new Map(near.filter((m) => m.score >= 0.8).map((m) => [m.tx_id, m])).values()];
    if (strong.length === 1) { found(strong[0].tx_id); link(strong[0].tx_id); return { action: "linked", tx_id: strong[0].tx_id, entry: present(getEntry(strong[0].tx_id)) }; }
  }
  const usual = usualAccount(merchant);
  const into = account ? resolveAccountOrFail(account) : usual ? getAccount(usual.id) : resolveAccountOrFail("");
  if (item.currency && into.currency !== item.currency) fail(`El gasto está en ${item.currency} y la cuenta ${into.name} en ${into.currency}.`);
  const amount_cents = income ? cents : -cents;
  const note = [first(item, "concept"), first(item, "ref")].filter((v) => v && v !== merchant).join(", ").slice(0, 2000);
  const cat = category ? resolveCategoryOrFail(category) : categoryByRule({ counterparty: merchant, note, amount_cents })
    ?? (usual?.category ? getCategory(usual.category) : item.category ? resolveCategory(item.category, income ? "income" : "expense").category : null);
  const entry = createEntry({ date, amount_cents, account_id: into.id, category_id: cat?.id ?? (typeof cat === "string" ? cat : null), counterparty: merchant, note, source: "agent" });
  link(entry.id);
  return { action: "created", tx_id: entry.id, entry: present(getEntry(entry.id)) };
}

export const MATERIAL_TOOLS = [
  tool("expense_record",
    "Record an expense described by another app, once, with its paper. Apuntar un gasto de otra app.\nexpense: {merchant, amount, date, due?, currency?, concept?, ref?, kind? (income for money in), document?: {uri, title}}. If the ledger already has it (same paper, or same amount, date and merchant) it is linked, not repeated: action says created, linked or already. The account is the one the merchant is usually paid from; with no history and several accounts it asks.\nSinónimos: apuntar factura, registrar ticket, llevar al libro, gasto de un papel, añadir compra",
    z.object({ expense: z.union([z.record(z.string(), z.any()), z.string()]), account: z.string().optional(), category: z.string().optional(), source: z.string().max(400).optional().describe("hoard:// address it comes from") }), { idempotentHint: true },
    (a) => recordExpense(a)),
];
