// Spending of one category month by month, and why a charge differs from the previous one of the same merchant.
// Both are read-only: the figures come from saved movements, accepted mail and the linked documents, never from a guess.
import { z } from "zod";
import { db } from "./db.js";
import { fail, monthField, RO, resolveCategoryOrFail, tool } from "./agent-helpers.js";
import { getCategory, listCategories } from "./categories.js";
import { addDays, addMonths, daysBetween, isMonth, monthRange, monthsBetween, thisMonth } from "./dates.js";
import { getEntry } from "./entries.js";
import { knowGet } from "./hoard-commons/fam-services.js";
import { formatCents } from "./money.js";
import { merchantKey } from "./recurring.js";

const money = (cents, currency) => formatCents(cents, currency === "EUR" ? "€" : currency);
const signed = (cents, currency) => `${cents > 0 ? "+" : ""}${money(cents, currency)}`;
const percent = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
const number = (value, digits = 2) => value.toLocaleString("es-ES", { maximumFractionDigits: digits });

// ---- one category, twelve months --------------------------------------------------------------------------------------

/** Net expense of a category (and its subcategories) per month, with the same month of the year before and the merchants behind it. */
export function categoryTrend({ category_id = null, to = thisMonth(), months = 12 } = {}) {
  if (!isMonth(to) || !Number.isInteger(months) || months < 2 || months > 36) fail("Usa to YYYY-MM y months entre 2 y 36.");
  const category = category_id ? getCategory(category_id) : null;
  if (category_id && !category) fail("No existe esa categoría.", { status: 404 });
  const ids = category ? [category.id, ...listCategories().filter((c) => c.parent_id === category.id).map((c) => c.id)] : [""];
  const from = addMonths(to, 1 - months);
  const first = addMonths(from, -12);
  const rows = db().prepare(`SELECT a.currency, substr(e.date, 1, 7) AS month, e.counterparty, -SUM(e.amount_cents) AS cents, COUNT(*) AS n
    FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE COALESCE(e.category_id, '') IN (SELECT value FROM json_each(?)) AND e.date >= ? AND e.date <= ? AND e.transfer_id IS NULL
      AND (? OR e.amount_cents < 0)
    GROUP BY a.currency, month, e.counterparty`).all(JSON.stringify(ids), monthRange(first).from, monthRange(to).to, category ? 1 : 0);
  const counts = new Map();
  for (const row of rows) if (row.month >= from) counts.set(row.currency, (counts.get(row.currency) || 0) + row.n);
  const list = monthsBetween(from, to);
  const currencies = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([currency]) => {
    const own = rows.filter((row) => row.currency === currency);
    const sum = (month) => own.reduce((total, row) => total + (row.month === month ? row.cents : 0), 0);
    const series = list.map((month) => ({ month, spent_cents: sum(month), year_before_cents: sum(addMonths(month, -12)) }));
    const merchants = new Map();
    for (const row of own) {
      if (row.month < from) continue;
      const key = merchantKey(row.counterparty) || row.counterparty;
      const item = merchants.get(key) || { merchant: row.counterparty || "Sin concepto", spent_cents: 0, count: 0 };
      item.spent_cents += row.cents;
      item.count += row.n;
      merchants.set(key, item);
    }
    const total = series.reduce((all, item) => all + item.spent_cents, 0);
    // The running month is not a whole one yet, so it stays out of the average.
    const whole = series.filter((item) => item.month < thisMonth() && item.spent_cents);
    return { currency, months: series, total_cents: total,
      average_cents: whole.length ? Math.round(whole.reduce((all, item) => all + item.spent_cents, 0) / whole.length) : null,
      highest: series.reduce((best, item) => (item.spent_cents > (best?.spent_cents ?? 0) ? item : best), null),
      merchants: [...merchants.values()].sort((a, b) => b.spent_cents - a.spent_cents).slice(0, 5) };
  });
  const top = currencies[0] || { currency: "EUR", months: list.map((month) => ({ month, spent_cents: 0, year_before_cents: 0 })), total_cents: 0, average_cents: null, highest: null, merchants: [] };
  const last = top.months.at(-1);
  const name = category?.name || "Sin categoría";
  const bits = [`${name}: ${money(last.spent_cents, top.currency)} en ${to}`];
  if (top.average_cents) bits.push(`la media de los meses completos es ${money(top.average_cents, top.currency)}`);
  if (last.year_before_cents) bits.push(`hace un año fueron ${money(last.year_before_cents, top.currency)} (${signed(last.spent_cents - last.year_before_cents, top.currency)})`);
  return { category: category ? { id: category.id, name, kind: category.kind, color: category.color } : { id: null, name, kind: "expense", color: null },
    from, to, ...top, currencies, verdict: `${bits.join("; ")}.` };
}

// ---- why a charge differs from the previous one ------------------------------------------------------------------------

const UNITS = [
  { unit: "kWh", pattern: "kwh", label: "consumo" },
  { unit: "m³", pattern: "m(?:3|³)", label: "consumo" },
  { unit: "GB", pattern: "gb", label: "datos" },
];
const toNumber = (text) => {
  const plain = /,\d{1,3}$/.test(text) ? text.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(?:\.\d{3})+$/.test(text) ? text.replace(/\./g, "") : text.replace(/,/g, "");
  return Number(plain);
};
const isoDate = (day, month, year) => `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;

/** Consumption and billing period written in a receipt. The total of a unit is its largest figure (lines add up to it). */
export function receiptFigures(text) {
  const body = String(text || "");
  const usage = {};
  for (const { unit, pattern } of UNITS) {
    const values = [...body.matchAll(new RegExp(`(?<![\\d/.,])(\\d[\\d.,]*)\\s*${pattern}(?![\\w/³])`, "gi"))]
      .map((hit) => toNumber(hit[1].replace(/[.,]+$/, ""))).filter((value) => value > 0);
    if (values.length) usage[unit] = Math.max(...values);
  }
  const span = /(?:del?|desde)\s+(?:el\s+)?(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\s+(?:al?|hasta)\s+(?:el\s+)?(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/i.exec(body);
  const days = span ? daysBetween(isoDate(span[4], span[5], span[6]), isoDate(span[1], span[2], span[3])) : null;
  return { usage, days: Number.isFinite(days) && days !== 0 && Math.abs(days) < 400 ? Math.abs(days) : null };
}

function apart(a, b) {
  return Math.abs(daysBetween(a, b));
}

function mailOf(entryId) {
  return db().prepare("SELECT message_id, subject, snippet, facts FROM mail_messages WHERE entry_id = ? ORDER BY ts DESC LIMIT 1").get(entryId) || null;
}

async function documentTexts(entries) {
  const uris = [...new Set(entries.flatMap((entry) => (entry?.docs || []).map((doc) => doc.ref)))].slice(0, 20);
  if (!uris.length) return new Map();
  let answer = null;
  try { answer = await knowGet(uris, { scope: { sphere: "personal" }, timeoutS: 5 }); } catch { answer = null; }
  return new Map((answer?.ok && Array.isArray(answer.result?.items) ? answer.result.items : [])
    .map((item) => [item.uri, [item.title, item.text, item.summary, item.excerpt].filter(Boolean).join("\n")]));
}

const chargeView = (row) => ({ ...(row.id ? { id: row.id, path: `/#/movimientos?tx=${encodeURIComponent(row.id)}` } : {}), date: row.date,
  counterparty: row.counterparty, amount_cents: row.amount, amount: money(row.amount, row.currency) });

/** The charge asked for: a saved movement, a receipt waiting in the mail review, or the latest charge of a merchant. */
function subject({ tx_id, message_id, merchant }) {
  if (message_id) {
    const mail = db().prepare("SELECT message_id, ts, subject, snippet, facts, entry_id FROM mail_messages WHERE message_id = ?").get(message_id);
    if (!mail) fail("No existe ese correo.", { status: 404 });
    if (mail.entry_id) return subject({ tx_id: mail.entry_id });
    const facts = JSON.parse(mail.facts || "{}");
    if (!facts.merchant || !facts.amount_cents) fail("Ese correo no tiene comercio e importe.", { status: 422 });
    return { id: null, date: facts.date || facts.mail_date || mail.ts.slice(0, 10), counterparty: facts.merchant, amount: Math.abs(facts.amount_cents),
      currency: facts.currency || "EUR", account_id: null, note: "", docs: [], mail };
  }
  let id = tx_id;
  if (!id) {
    const wanted = merchantKey(merchant || "");
    if (!wanted) fail("Indica tx_id, message_id o merchant.");
    id = db().prepare("SELECT id, counterparty FROM entries WHERE amount_cents < 0 AND transfer_id IS NULL ORDER BY date DESC, created_at DESC LIMIT 5000").all()
      .find((row) => merchantKey(row.counterparty) === wanted)?.id;
    if (!id) fail(`No hay cargos de ${merchant}.`, { status: 404 });
  }
  const entry = getEntry(id);
  if (!entry) fail("No existe ese movimiento.", { status: 404 });
  if (entry.amount_cents >= 0 || entry.transfer_id) fail("Solo se comparan gastos.", { status: 422 });
  const { currency } = db().prepare("SELECT currency FROM accounts WHERE id = ?").get(entry.account_id);
  return { ...entry, amount: -entry.amount_cents, currency, mail: mailOf(entry.id) };
}

/**
 * Compare a charge with the last accepted one of its merchant and split the difference into what the data shows: the length
 * of the period, the consumption and the price per unit, the same month of the year before and the usual amount.
 */
export async function explainCharge(input) {
  const current = subject(input);
  const key = merchantKey(current.counterparty);
  const rows = db().prepare(`SELECT e.id, e.date, e.counterparty, e.note, e.docs, -e.amount_cents AS amount, a.currency
    FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE e.amount_cents < 0 AND e.transfer_id IS NULL AND a.currency = ? AND e.date <= ? AND e.date >= ? AND e.id IS NOT ?
    ORDER BY e.date DESC, e.created_at DESC`).all(current.currency, current.date, addDays(current.date, -800), current.id)
    .filter((row) => key && merchantKey(row.counterparty) === key);
  const previous = rows[0];
  if (!previous) return { charge: chargeView(current), previous: null, difference_cents: null, reasons: [], verdict: `Es el primer cargo de ${current.counterparty}: no hay otro con el que compararlo.` };
  const before = { ...getEntry(previous.id), amount: previous.amount, currency: previous.currency, mail: mailOf(previous.id) };
  const texts = await documentTexts([current, before]);
  const textOf = (row) => [row.note, row.mail?.subject, row.mail?.snippet, ...(row.docs || []).map((doc) => texts.get(doc.ref))].filter(Boolean).join("\n");
  const [now, then] = [receiptFigures(textOf(current)), receiptFigures(textOf(before))];
  const difference = current.amount - before.amount;
  const cash = (cents) => money(cents, current.currency);
  const reasons = [];
  const days = now.days ?? apart(current.date, before.date);
  const daysBefore = then.days ?? (rows[1] ? apart(before.date, rows[1].date) : null);
  const measured = UNITS.find(({ unit }) => now.usage[unit] && then.usage[unit]);
  if (measured) {
    const { unit, label } = measured;
    const [used, usedBefore] = [now.usage[unit], then.usage[unit]];
    const [price, priceBefore] = [current.amount / used, before.amount / usedBefore];
    const byUse = Math.round((used - usedBefore) * priceBefore);
    reasons.push({ kind: "usage", unit, now: used, before: usedBefore, effect_cents: byUse,
      text: `${label === "datos" ? "Datos" : "Consumo"} de ${number(used)} ${unit} frente a ${number(usedBefore)}: ${signed(byUse, current.currency)} al precio de antes.` });
    if (difference !== byUse) reasons.push({ kind: "price", unit, now: price / 100, before: priceBefore / 100, effect_cents: difference - byUse,
      text: `Cada ${unit} sale a ${number(price / 100, 3)} frente a ${number(priceBefore / 100, 3)} contando la parte fija: ${signed(difference - byUse, current.currency)}.` });
  }
  if (days > 0 && daysBefore > 0 && Math.abs(days - daysBefore) >= Math.max(4, daysBefore * 0.2)) {
    const byDays = Math.round((days - daysBefore) * (before.amount / daysBefore));
    reasons.push({ kind: "period", now: days, before: daysBefore, ...(measured ? {} : { effect_cents: byDays }),
      text: `${now.days ? "El periodo facturado cubre" : "Han pasado"} ${days} días frente a ${daysBefore}${measured ? "." : `: a ${cash(Math.round(before.amount / daysBefore))} al día supone ${signed(byDays, current.currency)}.`}` });
  }
  const yearAgo = rows.filter((row) => Math.abs(apart(current.date, row.date) - 365) <= 20)
    .sort((a, b) => Math.abs(apart(current.date, a.date) - 365) - Math.abs(apart(current.date, b.date) - 365))[0];
  if (yearAgo) {
    const sinceYear = current.amount - yearAgo.amount;
    const seasonal = difference !== 0 && Math.abs(sinceYear) < Math.abs(difference) / 2;
    reasons.push({ kind: "year", now: current.amount, before: yearAgo.amount, date: yearAgo.date, seasonal,
      text: `Hace un año (${yearAgo.date}) fueron ${cash(yearAgo.amount)}: ${signed(sinceYear, current.currency)}${seasonal ? ", así que encaja con la época del año" : ""}.` });
  }
  const last = rows.slice(0, 12).map((row) => row.amount).sort((a, b) => a - b);
  if (last.length >= 3) {
    const [low, high] = [last[0], last.at(-1)];
    const middle = last.length % 2 ? last[(last.length - 1) / 2] : Math.round((last[last.length / 2 - 1] + last[last.length / 2]) / 2);
    const place = current.amount > high ? "es el más alto" : current.amount < low ? "es el más bajo" : "está dentro de lo habitual";
    reasons.push({ kind: "usual", now: current.amount, before: middle, low, high,
      text: `De los últimos ${last.length} cargos (de ${cash(low)} a ${cash(high)}, lo normal ${cash(middle)}), este ${place}.` });
  }
  const way = difference > 0 ? "sube" : "baja";
  const change = percent(current.amount, before.amount);
  const measuredText = reasons.filter((reason) => reason.effect_cents != null).map((reason) => reason.text).join(" ");
  const verdict = difference === 0
    ? `${current.counterparty}: ${cash(current.amount)}, igual que el ${before.date}.`
    : `${current.counterparty} ${way} ${cash(Math.abs(difference))}${change == null ? "" : ` (${change > 0 ? "+" : ""}${change} %)`} respecto al ${before.date}. ${measuredText || "Los movimientos no dicen la causa: vincula la factura para comparar consumo y periodo."}`;
  return { charge: chargeView(current), previous: chargeView(before), difference_cents: difference, difference: signed(difference, current.currency), change_percent: change,
    currency: current.currency, reasons, documents: [current, before].flatMap((row) => (row.docs || []).map((doc) => ({ uri: doc.ref, label: doc.label, read: texts.has(doc.ref) }))), verdict };
}

// ---- routes and tools ---------------------------------------------------------------------------------------------------

const trendInput = z.object({ category: z.string().optional().describe("Category name or id. Without it, the uncategorised movements"), to: monthField.describe("Last month, default the current one"),
  months: z.number().int().min(2).max(36).default(12) });
const chargeInput = z.object({ tx_id: z.string().optional().describe("Saved movement"), message_id: z.string().optional().describe("Receipt waiting in the mail review"),
  merchant: z.string().trim().optional().describe("Latest charge of this merchant") });

export function installChargeRoutes(app) {
  app.get("/api/reports/category", (req, res) => res.json(categoryTrend({ category_id: req.query.category_id || null,
    to: req.query.to || thisMonth(), months: req.query.months === undefined ? 12 : Number(req.query.months) })));
  app.get("/api/charges/explain", async (req, res, next) => {
    try { res.json(await explainCharge(chargeInput.parse(req.query))); } catch (error) { next(error); }
  });
}

export const CHARGE_TOOLS = [
  tool("category_trend", "Spending of one category month by month. Evolución de una categoría.\nReturns each month with the same month of the year before, the average, the highest month and the main merchants, by currency. Includes subcategories.\nSinónimos: gráfico por categoría, cuánto gasto en luz cada mes, evolución del gasto, doce meses de una categoría",
    trendInput, RO, ({ category, to, months }) => categoryTrend({ category_id: category ? resolveCategoryOrFail(category).id : null, to, months })),
  tool("explain_charge", "Explain why a charge differs from the previous one. Explicar un recibo.\nCompares with the last accepted charge of the same merchant: consumption and unit price from the linked documents or the mail, billing period, same time last year and usual amount. Quote reasons as given; when there is none, say the cause is not in the data.\nSinónimos: por qué sube la luz, diferencia con el último recibo, comparar facturas, por qué me cobran más",
    chargeInput, { ...RO, openWorldHint: true }, explainCharge),
];
