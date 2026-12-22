// What an agent proposes over the ledger, kept apart until the person keeps or discards each change: movements, budgets,
// subscriptions, invoices and scenarios as documents, one place per field. The contract is the family's (proposals.md).
import { db, transaction, dataDir } from "./db.js";
import { getAccount, listAccounts, resolveAccountFuzzy } from "./accounts.js";
import { createCategory, deleteCategory, getCategory, resolveCategory, updateCategory } from "./categories.js";
import { createEntry, deleteEntry, getEntry, updateEntry } from "./entries.js";
import { onFound } from "./family-materials.js";
import { attachDoc, detachDoc } from "./tx-links.js";
import { addScenarioLine, createScenario, deleteScenario, deleteScenarioLine, getScenario, updateScenario, updateScenarioLine } from "./forecast.js";
import { createReceivable, deleteReceivable, getReceivable, updateReceivable } from "./receivables.js";
import { createSubscription, deleteSubscription, getSubscription, listSubscriptions, updateSubscription } from "./subscriptions.js";
import { formatCents, parseAmount } from "./money.js";
import { AFTER, createProposals } from "./hoard-commons/fam-proposals.js";

const fail = (message, status = 400) => Object.assign(new Error(message), { status, code: status === 404 ? "not_found" : "invalid_arguments", expose: true });
const euros = (cents) => (cents === null || cents === undefined ? null : Math.round(cents) / 100);
const cents = (value) => {
  const out = typeof value === "number" ? Math.round(value * 100) : parseAmount(value);
  if (!Number.isSafeInteger(out) || out === null) throw fail(`Importe no válido: ${value}.`);
  return out;
};
const only = (source, names) => Object.fromEntries(names.map((n) => [n, source[n]]));
const accountName = (id) => (id ? getAccount(id)?.name ?? "" : "");
const categoryName = (id) => (id ? getCategory(id)?.name ?? "" : "");
const accountId = (name) => { const { account } = resolveAccountFuzzy(String(name ?? "")); if (!account) throw fail(`No hay una cuenta «${name}».`); return account.id; };
/** The category by its name. With `kind`, one that was asked for and does not exist yet is made: it came with the movement. */
const categoryId = (name, kind = "") => {
  if (!name) return null;
  const { category, candidates } = resolveCategory(String(name));
  if (category) return category.id;
  if (!kind || candidates.length > 1) throw fail(`No hay una categoría «${name}».`);
  return createCategory({ name: String(name), kind }).id;
};
/** A thing kept from a proposal lives under the id the proposal gave it: later changes of the same proposal point at it. */
const rename = (table, from, to) => { if (from !== to) db().prepare(`UPDATE ${table} SET id = ? WHERE id = ?`).run(to, from); };

const LABELS = {
  counterparty: "concepto", amount: "importe", date: "fecha", category: "categoría", account: "cuenta", note: "nota", tags: "etiquetas", documents: "papeles",
  name: "nombre", budget: "presupuesto", kind: "tipo", archived: "archivada", color: "color", merchant: "servicio", currency: "moneda", period: "periodo", status: "estado",
  next_charge_date: "próximo cobro", trial_end_date: "fin de la prueba", notes: "notas", client: "cliente", concept: "concepto", due_date: "vencimiento", issued_date: "emisión",
  reference: "referencia", email: "correo", payment_terms: "condiciones de pago", payment_link: "enlace de pago", lines: "supuestos",
};
const title = (doc) => doc?.counterparty || doc?.name || doc?.merchant || doc?.client || "";
function label(doc, where) {
  const [head, id, field] = String(where).split("/");
  if (!head) return [title(doc), doc?.amount === undefined || doc?.amount === null ? "" : formatCents(cents(doc.amount))].filter(Boolean).join(", ");
  if (head === "lines" && id) { const line = doc?.lines?.find((l) => l.id === id); return [line?.label, LABELS[field]].filter(Boolean).join(", "); }
  const text = LABELS[head] || head;
  return text[0].toUpperCase() + text.slice(1);
}

// ------------------------------------------------------------------ each thing as a document
const TX = ["date", "counterparty", "note"];
const loadTx = (id) => {
  const e = getEntry(id);
  return e && { ...only(e, TX), amount: euros(e.amount_cents), category: categoryName(e.category_id), account: accountName(e.account_id), tags: e.tags, documents: e.docs.map((d) => ({ id: d.ref, title: d.label })) };
};
const txPatch = {
  amount: (v) => ({ amount_cents: cents(v) }), category: (v, signed) => ({ category_id: categoryId(v, signed > 0 ? "income" : "expense") }), account: (v) => ({ account_id: accountId(v) }), tags: (v) => ({ tags: v ?? [] }),
  date: (date) => ({ date }), counterparty: (v) => ({ counterparty: v ?? "" }), note: (v) => ({ note: v ?? "" }),
};
function applyTx({ id, parts, op }, value) {
  const [head, ref] = parts;
  if (head === undefined) {
    if (op === "delete" || value === undefined) {
      db().prepare("DELETE FROM mail_messages WHERE entry_id = ? AND message_id LIKE 'paste:%'").run(id);        // a receipt that was pasted can be pasted again
      deleteEntry(id);
      return null;
    }
    const patch = Object.assign({}, ...Object.entries(value).filter(([k]) => txPatch[k]).map(([k, v]) => txPatch[k](v, cents(value.amount))));
    const made = createEntry({ ...patch, account_id: patch.account_id ?? listAccounts({ includeArchived: false })[0]?.id, source: "agent" });
    rename("entries", made.id, id);
    for (const d of value.documents || []) attachDoc(id, d.id, d.title || "");
    return null;
  }
  if (head === "documents") {
    if (!ref || parts.at(-1) === AFTER) return null;
    if (value === undefined) detachDoc(id, ref);
    else attachDoc(id, ref, typeof value === "string" ? value : value.title || "");
    return null;
  }
  if (!txPatch[head]) throw fail(`No se puede escribir en ${parts.join("/")}.`);
  if (!updateEntry(id, txPatch[head](value, getEntry(id)?.amount_cents))) throw fail("El movimiento no existe.", 404);
  return null;
}

const loadCategory = (id) => { const c = getCategory(id); return c && { name: c.name, kind: c.kind, budget: euros(c.monthly_budget), color: c.color, archived: !!c.archived }; };
const categoryPatch = (doc) => Object.fromEntries(Object.entries(doc).map(([k, v]) => (k === "budget" ? ["monthly_budget", v === null || v === undefined ? null : Math.abs(cents(v))] : k === "color" ? [k, v ?? null] : [k, v])));
function applyCategory({ id, parts }, value) {
  if (!parts.length) {
    if (value === undefined) { deleteCategory(id); return null; }
    const { archived, ...rest } = value;
    rename("categories", createCategory(categoryPatch(rest)).id, id);
    if (archived) updateCategory(id, { archived });
  } else if (!updateCategory(id, categoryPatch({ [parts[0]]: value }))) throw fail("La categoría no existe.", 404);
  return null;
}

const SUB = ["merchant", "currency", "period", "status", "next_charge_date", "trial_end_date", "notes"];
const loadSubscription = (id) => { const s = getSubscription(id); return s && { ...only(s, SUB), amount: euros(s.amount_cents), category: categoryName(s.category_id), account: accountName(s.account_id) }; };
const subscriptionPatch = (doc) => Object.assign({}, ...Object.entries(doc).map(([k, v]) => (k === "amount" ? { amount_cents: cents(v) } : k === "category" ? { category_id: categoryId(v) } : k === "account" ? { account_id: v ? accountId(v) : null }
  : { [k]: v ?? (k === "notes" ? "" : null) })));
function applySubscription({ id, parts }, value) {
  if (!parts.length) {
    if (value === undefined) { deleteSubscription(id); return null; }
    rename("subscriptions", createSubscription(subscriptionPatch(value), { source: "agent" }).id, id);
  } else if (!updateSubscription(id, subscriptionPatch({ [parts[0]]: value }))) throw fail("La suscripción no existe.", 404);
  return null;
}

const BILL = ["client", "concept", "currency", "issued_date", "due_date", "status", "reference", "notes", "email", "payment_terms", "payment_link"];
const loadReceivable = (id) => { const r = getReceivable(id); return r && { ...only(r, BILL), amount: euros(r.amount_cents) }; };
const receivablePatch = (doc) => Object.assign({}, ...Object.entries(doc).map(([k, v]) => (k === "amount" ? { amount_cents: cents(v) } : { [k]: v ?? "" })));
function applyReceivable({ id, parts }, value) {
  if (!parts.length) {
    if (value === undefined) { deleteReceivable(id); return null; }
    const { status, ...rest } = value;
    rename("receivables", createReceivable(receivablePatch(rest)).id, id);
    if (status && status !== "pending") updateReceivable(id, { status });
  } else if (!updateReceivable(id, receivablePatch({ [parts[0]]: value }))) throw fail("El cobro no existe.", 404);
  return null;
}

const lineDoc = (l) => ({ id: l.id, label: l.label, amount: euros(l.amount_cents), account: accountName(l.account_id), start_month: l.start_month, end_month: l.end_month, cadence: l.cadence });
const loadScenario = (id) => { const s = getScenario(id); return s && { name: s.name, lines: s.lines.map(lineDoc) }; };
const linePatch = ({ id: _id, ...doc }) => Object.assign({}, ...Object.entries(doc).map(([k, v]) => (k === "amount" ? { amount_cents: cents(v) } : k === "account" ? { account_id: accountId(v) } : { [k]: v ?? null })));
function applyScenario({ id, parts }, value) {
  const [head, line, field] = parts;
  if (head === undefined) {
    if (value === undefined) { deleteScenario(id); return null; }
    rename("scenarios", createScenario({ name: value.name }).id, id);
    for (const l of value.lines || []) rename("scenario_lines", addScenarioLine(id, linePatch(l)).id, l.id);
  } else if (head === "name") updateScenario(id, { name: value });
  else if (head === "lines" && line && parts.at(-1) !== AFTER) {
    if (field) updateScenarioLine(id, line, linePatch({ [field]: value }));
    else if (value === undefined) deleteScenarioLine(id, line);
    else rename("scenario_lines", addScenarioLine(id, linePatch(value)).id, line);
  }
  return null;
}

// ------------------------------------------------------------------ which thing each tool writes
const uri = (kind, id) => (id ? [`hoard://ledger/${kind}/${encodeURIComponent(id)}`] : []);
const named = (list, ref, name) => list.find((x) => x.id === ref || String(x[name]).toLowerCase() === String(ref).toLowerCase())?.id;
/** A pasted receipt made a movement of its own: it did not join one that the bank had brought. */
const pasted = (result) => result?.state === "recorded" && !result.already && !result.mail?.matched_bank && !!result.entry?.id;
function things(name, args, result) {
  if (["add_entry", "update_entry", "expense_record"].includes(name)) return uri("tx", args.id || result?.entry?.id || result?.tx_id);
  if (name === "mail_paste") return pasted(result) ? uri("tx", result.entry.id) : [];
  if (name === "delete_entry") { const e = getEntry(args.id); return [...uri("tx", args.id), ...(e?.transfer_id ? db().prepare("SELECT id FROM entries WHERE transfer_id = ? AND id != ?").all(e.transfer_id, args.id).flatMap((r) => uri("tx", r.id)) : [])]; }
  if (name === "transfer") return [...uri("tx", result?.out?.id), ...uri("tx", result?.in?.id)];
  if (name === "tx_attach_doc") return uri("tx", args.tx_id);
  if (name === "set_budget") return uri("category", resolveCategory(args.category, "expense").category?.id);
  if (name === "upsert_category") return uri("category", result?.category?.id || resolveCategory(args.name).category?.id);
  if (name === "create_scenario") return uri("scenario", result?.id);
  if (args.scenario_id) return uri("scenario", args.scenario_id);
  if (name.startsWith("subscription_")) return uri("subscription", result?.subscription?.id || (args.ref ? named(listSubscriptions(), args.ref, "merchant") : null));
  if (name.startsWith("receivable_")) return uri("receivable", result?.receivable?.id || (args.ref && getReceivable(args.ref) ? args.ref : null));
  return [];
}

/** The tools that write only what these documents show: they run on a copy and what they did becomes changes. */
export const REHEARSE = ["add_entry", "update_entry", "delete_entry", "transfer", "tx_attach_doc", "expense_record", "set_budget", "upsert_category", "create_scenario", "add_scenario_line", "update_scenario_line",
  "delete_scenario_line", "subscription_create", "subscription_update", "subscription_delete", "receivable_add", "receivable_update",
  "list_entries", "search_entries", "summary", "budget_status", "balance", "cash_forecast", "forecast_month"];

/** The tools that make a whole thing: undoing one takes it away. An expense may be in the ledger already ("": nothing was written). */
const CREATES = { add_entry: "tx", mail_paste: "tx", transfer: "tx", create_scenario: "scenario", subscription_create: "subscription", receivable_add: "receivable",
  expense_record: (r) => ({ created: "tx", already: "" })[r.action] ?? null, upsert_category: (r) => (r.created ? "category" : null) };

export function createLedgerProposals(tools) {
  const proposals = createProposals({ app: "ledger", dataDir: dataDir(), sandbox: (fn) => transaction(fn) });
  const at = (hash) => (id) => `/#/${hash}${encodeURIComponent(id)}`;
  const kind = (name, load, apply, hash) => proposals.kind(name, { load, apply, label, whole: true, title: (id) => title(load(id)), url: at(hash) });
  kind("tx", loadTx, applyTx, "movimientos?tx=");
  kind("category", loadCategory, applyCategory, "categorias?category=");
  kind("subscription", loadSubscription, applySubscription, "suscripciones?subscription=");
  kind("receivable", loadReceivable, applyReceivable, "cobros?receivable=");
  kind("scenario", loadScenario, applyScenario, "prevision?scenario=");
  proposals.tools(tools, { rehearse: REHEARSE, things, creates: CREATES });
  // An expense that was already in the ledger only gets its paper: which movement it is, is known when it is written.
  onFound((id) => proposals.changes.was(uri("tx", id)[0], loadTx(id)));
  return proposals;
}
