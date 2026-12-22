// The cash line: the money there will be each day from today on, with everything that is already known to come and go. It joins
// the ledger's own (subscriptions, charges and income that repeat, invoices, the average of the rest) with the papers filed in
// Kafka that say an amount and a day. A paper wins over an estimate of the same charge. Nothing here is written as a movement.
import { z } from "zod";
import { db, getSetting, setSetting } from "./db.js";
import { accountBalances, atHand } from "./accounts.js";
import { RO, fail, tool } from "./agent-helpers.js";
import { addDays, addMonths, addMonthsToDate, daysBetween, monthRange, today as todayLocal } from "./dates.js";
import { appLink, callApp } from "./family.js";
import { getScenario } from "./forecast.js";
import { merchantMatches } from "./mail-match.js";
import { formatCents } from "./money.js";
import { averageSpend, incomeLines, mainCurrency, notedLines, occurrences, subscriptionLines, subscriptionsMonthly } from "./outlook.js";
import { filedAsPaper, unpaidBills } from "./bills.js";
import { askedMoney, saidIncome } from "./known.js";
import { outstandingReceivableLines } from "./receivables.js";
import { merchantKey, recurringCandidates } from "./recurring.js";
import { listSubscriptions } from "./subscriptions.js";

const PAPERS = "cash.papers";
const SETTINGS = "cash.settings";
const PAPERS_LAST_MS = 10 * 60 * 1000;
const PAID_WITHIN = 45;                  // a paper is looked for among the movements this many days before its date
const SAME_CHARGE_DAYS = 20;             // an estimate this close to the date of a paper of the same merchant is that paper
const COSTS = new Set(["payment", "renewal", "fine_discount", "tax", "tax_due", "itv"]);

export const cashInput = z.object({
  days: z.coerce.number().int().min(7).max(400).default(90),
  scenario_id: z.string().max(80).default(""),
  papers: z.enum(["auto", "fresh", "off"]).default("auto"),
});

const settingsInput = z.object({ accounts: z.array(z.string()).max(50).optional(), cushion_cents: z.number().int().min(0).max(100_000_000_00).optional(), daily: z.boolean().optional() });
export const cashSettings = () => ({ accounts: [], cushion_cents: 0, daily: true, ...getSetting(SETTINGS, {}) });
export const updateCashSettings = (patch) => setSetting(SETTINGS, { ...cashSettings(), ...settingsInput.parse(patch) });

// ------------------------------------------------------------------ the papers of Kafka
const cents = (value) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null; };

/** Open deadlines with an amount, as Kafka tells them. When it does not answer, the ones it told last time. */
export async function readPapers({ fresh = false } = {}) {
  const saved = getSetting(PAPERS, null);
  if (!fresh && saved && Date.now() - Date.parse(saved.at) < PAPERS_LAST_MS) return { ok: true, at: saved.at, items: saved.items };
  const out = await callApp("kafka", "deadlines_list", { filter: "open", limit: 200 });
  if (!out.ok) return { ok: false, error: out.error, at: saved?.at || null, items: saved?.items || [] };
  const items = (out.result?.deadlines || []).filter((d) => COSTS.has(d.kind) && cents(d.amount)).map((d) => ({
    id: d.id, title: d.title, kind: d.kind, date: d.date, amount_cents: cents(d.amount), issuer: d.document?.issuer || "", doc_id: d.doc_id || "", currency: d.document?.currency || d.currency || "EUR",
  }));
  return { ok: true, ...setSetting(PAPERS, { at: new Date().toISOString(), items }) };
}

/** The movement that already paid a paper: the one that carries it, or one alone with its amount, near its date and of its issuer.
 *  `taken`: movements that paid another charge of the same kind and amount; the second instalment is not paid by the first one's. */
const chargeOf = (id, paper) => `${id} ${paper.kind} ${paper.amount_cents}`;
function paidBy(paper, taken = new Set()) {
  if (paper.doc_id) {
    const own = db().prepare("SELECT id FROM entries WHERE docs LIKE ? AND amount_cents < 0 AND date >= ? ORDER BY date DESC").all(`%hoard://kafka/document/${paper.doc_id}"%`, addDays(paper.date, -PAID_WITHIN)).find((e) => !taken.has(chargeOf(e.id, paper)));
    if (own) return own.id;
  }
  const near = db().prepare("SELECT id, counterparty, note FROM entries WHERE amount_cents = ? AND date BETWEEN ? AND ? AND transfer_id IS NULL").all(-paper.amount_cents, addDays(paper.date, -PAID_WITHIN), addDays(paper.date, 15))
    .filter((e) => !taken.has(chargeOf(e.id, paper)) && [paper.issuer, paper.title].some((name) => name && (merchantMatches(e.counterparty, name) || merchantMatches(name, e.counterparty))));
  return near.length === 1 ? near[0].id : null;
}
/** One charge told twice by its paper counts once: a renewal beside its payment, and a fine beside its reduced price while that lasts. */
function toldTwice(paper, all, today) {
  const same = paper.doc_id ? all.filter((p) => p !== paper && p.doc_id === paper.doc_id) : [];
  const lasts = (p) => p.kind === "fine_discount" && (p.date >= today || !!paidBy(p));
  if (paper.kind === "renewal") return same.some((p) => p.kind === "payment" && p.amount_cents === paper.amount_cents && Math.abs(daysBetween(p.date, paper.date)) <= SAME_CHARGE_DAYS);
  if (paper.kind === "fine_discount") return !lasts(paper) && same.some((p) => p.kind === "payment");
  return paper.kind === "payment" && same.some((p) => lasts(p) && p.amount_cents < paper.amount_cents);
}
const paperUri = (paper) => `hoard://kafka/deadline/${encodeURIComponent(paper.id)}`;

// ------------------------------------------------------------------ what repeats
/** Charges of every month or quarter that are not a subscription; one whose amount changes goes with its usual one. */
function repeated(currency, from, to, today, subscriptions) {
  const lines = []; let monthly = 0;
  for (const c of recurringCandidates({ to: today.slice(0, 7), months: 12 }).candidates) {
    if (c.currency !== currency || subscriptions.some((s) => merchantMatches(c.counterparty, s.merchant) || merchantKey(c.counterparty) === s.merchant_key)) continue;
    const amount = c.variable ? c.typical_amount_cents : c.latest_amount_cents;
    monthly += c.frequency === "quarterly" ? Math.round(amount / 3) : amount;
    for (const date of occurrences(addMonthsToDate(c.last_date, c.frequency === "quarterly" ? 3 : 1), c.frequency, from, to)) {
      lines.push({ kind: "recurring", label: c.counterparty, date, amount_cents: -amount, estimated: c.variable, source: `recurring:${merchantKey(c.counterparty)}`, path: `#/movimientos?${new URLSearchParams({ from: "", text: c.counterparty })}` });
    }
  }
  return { lines, monthly };
}

function scenarioLines(id, accounts, from, to) {
  const scenario = id ? getScenario(id) : null;
  if (id && !scenario) fail("Escenario no encontrado.", { status: 404 });
  const counted = new Set(accounts.map((a) => a.id));
  const lines = (scenario?.lines || []).filter((l) => counted.has(l.account_id)).flatMap((l) => {
    const last = l.cadence === "once" ? `${l.start_month}-28` : l.end_month ? `${l.end_month}-28` : to;
    return occurrences(`${l.start_month}-01`, l.cadence === "once" ? "yearly" : l.cadence, from, last < to ? last : to)
      .map((date) => ({ kind: "scenario", label: l.label, date, amount_cents: l.amount_cents, source: l.id, path: `#/prevision?scenario=${encodeURIComponent(id)}` }));
  });
  return { scenario, lines };
}

function run(start, days, events, daily) {
  const byDay = new Map();
  for (const e of events) byDay.set(e.date, (byDay.get(e.date) || 0) + e.amount_cents);
  let cents = start, spent = 0;
  return days.map((date, i) => {
    const upTo = Math.round(daily * i);                 // the rest of the spending, spread day by day without losing a cent
    cents += (byDay.get(date) || 0) - (upTo - spent);
    spent = upTo;
    return { date, cents };
  });
}
/** «600 € gastados este mes, 300 más si sigue como siempre; 90 € en recibos antes del 31». */
function toldSoFar(currency, today, events, daily, money) {
  const { from, to } = monthRange(today.slice(0, 7));
  const spent = db().prepare(`SELECT COALESCE(-SUM(e.amount_cents), 0) AS s FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE a.currency = ? AND e.amount_cents < 0 AND e.transfer_id IS NULL AND e.date BETWEEN ? AND ?`).get(currency, from, today).s;
  const usual = Math.round(daily * daysBetween(today, to)), due = -events.filter((e) => e.amount_cents < 0 && e.date <= to).reduce((s, e) => s + e.amount_cents, 0);
  return { spent_cents: spent, spent: money(spent), usual_cents: usual, usual: money(usual), due_cents: due, due: money(due), until: to };
}
const lowest = (line) => line.reduce((low, d) => (d.cents < low.cents ? d : low), line[0]);

export async function cashLine(input = {}, { today = todayLocal() } = {}) {
  const { days: ahead, scenario_id, papers: how } = cashInput.parse(input);
  const settings = cashSettings();
  const every = accountBalances(today).filter((a) => !a.archived);
  const currency = mainCurrency(every);
  const same = every.filter((a) => a.currency === currency);
  // without a choice, the money at hand: savings are what one would rather not touch
  const chosen = same.filter((a) => settings.accounts.includes(a.id));
  const accounts = chosen.length ? chosen : same.filter((a) => a.type !== "savings").length ? same.filter((a) => a.type !== "savings") : same;
  const start = accounts.reduce((s, a) => s + atHand(a), 0);
  const first = addDays(today, 1), to = addDays(today, ahead);

  const subscriptions = listSubscriptions();
  const subs = subscriptionLines(currency, first, to).map((l) => ({ ...l, path: `#/suscripciones?subscription=${encodeURIComponent(l.source)}`, uri: `hoard://ledger/subscription/${encodeURIComponent(l.source)}` }));
  const again = repeated(currency, first, to, today, subscriptions);
  const invoices = outstandingReceivableLines({ currency, from: today, to });
  const payers = new Set(invoices.map((l) => merchantKey(l.label)));
  const income = [];
  for (let m = today.slice(0, 7); m <= to.slice(0, 7); m = addMonths(m, 1)) {
    income.push(...incomeLines(currency, first, `${m}-31` < to ? `${m}-31` : to, today).filter((l) => l.date.startsWith(m) && l.date <= to && !payers.has(merchantKey(l.label))));
  }
  income.push(...saidIncome(currency, first, to, today, income));
  let events = [...subs, ...again.lines, ...invoices, ...income];

  const papers = how === "off" ? { ok: true, off: true, at: null, items: [] } : await readPapers({ fresh: how === "fresh" });
  const paid = [], filed = [], taken = new Set();
  // what is known for sure takes the place of the estimate of the same merchant around that day
  const takeEstimate = (date, names) => {
    const twin = events.filter((e) => e.amount_cents < 0 && !e.paper && Math.abs(daysBetween(e.date, date)) <= SAME_CHARGE_DAYS && names.some((n) => n && (merchantMatches(e.label, n) || merchantMatches(n, e.label))))
      .sort((a, b) => Math.abs(daysBetween(a.date, date)) - Math.abs(daysBetween(b.date, date)))[0];
    if (twin) events = events.filter((e) => e !== twin);
    return twin ? { instead_of_cents: twin.amount_cents } : {};
  };
  for (const line of notedLines(accounts.map((a) => a.id), first, to)) filed.push({ ...line, ...(line.amount_cents < 0 ? takeEstimate(line.date, [line.label]) : {}) });
  const alreadyNoted = filed.length;
  for (const paper of [...papers.items].sort((a, b) => a.date.localeCompare(b.date))) {
    if (paper.currency !== currency || paper.date > to || paper.date < addDays(today, -PAID_WITHIN)) continue;
    const entry = paidBy(paper, taken);
    if (entry) taken.add(chargeOf(entry, paper));
    const line = { kind: "paper", label: paper.issuer || paper.title, title: paper.title, date: paper.date < first ? first : paper.date, due: paper.date, amount_cents: -paper.amount_cents, source: paper.id, uri: paperUri(paper), path: paperUri(paper) };
    if (entry) { paid.push({ id: paper.id, title: paper.title, amount_cents: paper.amount_cents, date: paper.date, uri: line.uri, tx_id: entry }); continue; }
    if (toldTwice(paper, papers.items, today)) continue;
    filed.push({ ...line, paper: true, ...takeEstimate(paper.date, [paper.issuer, paper.title]) });
  }
  const papersCounted = filed.length - alreadyNoted;
  const papersLeft = [...papers.items];                 // each paper tells one bill
  for (const { message_id, facts } of unpaidBills({ today })) {
    if (facts.amount_cents == null || (facts.currency || "EUR") !== currency || facts.due_date > to || filedAsPaper(facts, papersLeft)) continue;
    filed.push({ kind: "bill", label: facts.merchant, date: facts.due_date < first ? first : facts.due_date, due: facts.due_date, amount_cents: -facts.amount_cents, source: `bill:${message_id}`, path: "#/correo", ...takeEstimate(facts.due_date, [facts.merchant]) });
  }
  events.push(...filed);

  const plan = scenarioLines(scenario_id, accounts, first, to);
  const fixed = subscriptionsMonthly(currency, subscriptions) + again.monthly;
  const daily = settings.daily ? (Math.max(0, averageSpend(currency, today) - fixed) * 12) / 365 : 0;
  const days = Array.from({ length: ahead + 1 }, (_, i) => addDays(today, i));
  const base = run(start, days, events, daily);
  const line = plan.scenario ? run(start, days, [...events, ...plan.lines], daily) : base;
  const low = lowest(line), cushion = settings.cushion_cents;
  const short = line.find((d) => d.cents < cushion) || null;

  const all = [...events, ...plan.lines].sort((a, b) => a.date.localeCompare(b.date) || a.amount_cents - b.amount_cents);
  const overdue = outstandingReceivableLines({ currency, to: addDays(today, -1) });
  const spare = same.filter((a) => !accounts.includes(a) && a.balance > 0).sort((a, b) => b.balance - a.balance);
  const sym = currency === "EUR" ? "€" : currency, money = (c) => formatCents(c, sym);
  // without a balance to start from, or with nothing coming in, how much will be left is not known: what is known is told instead
  const asked = askedMoney(today), blind = !!asked?.accounts.length;
  const missing = short && !asked ? cushion - low.cents : 0;
  return {
    ok: true, currency, today, to, ...(asked ? { asked, told: toldSoFar(currency, today, events, daily, money) } : {}),
    start_cents: blind ? null : start, start: blind ? null : money(start), end_cents: asked ? null : line.at(-1).cents, end: asked ? null : money(line.at(-1).cents),
    lowest: asked ? null : { ...low, amount: money(low.cents) }, short_from: asked ? null : short?.date || null, missing_cents: missing, missing: missing ? money(missing) : null,
    cushion_cents: cushion, daily_cents: Math.round(daily), accounts: accounts.map((a) => ({ id: a.id, name: a.name, balance_cents: a.balance })), other_accounts: same.filter((a) => !accounts.includes(a)).map((a) => ({ id: a.id, name: a.name, balance_cents: a.balance })),
    days: blind ? [] : line, ...(plan.scenario && !asked ? { scenario: { id: plan.scenario.id, name: plan.scenario.name }, without: { days: base, lowest: lowest(base) } } : {}),
    events: all.map((e) => ({ ...e, amount: money(e.amount_cents) })),
    // what could cover the gap, from the ledger itself: invoices already due and money in the accounts left out
    ways: missing ? [...overdue.map((r) => ({ kind: "claim", label: r.label, amount_cents: r.amount_cents, path: r.path })), ...spare.map((a) => ({ kind: "transfer", label: a.name, account_id: a.id, to_account_id: accounts[0]?.id, amount_cents: Math.min(a.balance, missing), path: "" }))] : [],
    overdue: overdue.map((r) => ({ label: r.label, amount_cents: r.amount_cents, date: r.date, path: r.path })),
    papers: { ok: papers.ok, off: !!papers.off, at: papers.at, count: papersCounted, error: papers.error }, paid_papers: paid,
    skipped_currencies: [...new Set(every.map((a) => a.currency).filter((c) => c !== currency))],
  };
}

/** The day the money goes under the cushion, for the family agenda, when it is less than a month away. */
export async function shortfallItems(from, to, { today = todayLocal() } = {}) {
  let cash;
  try { cash = await cashLine({ days: 30 }, { today }); } catch { return []; }
  if (!cash.short_from || !cash.accounts.length) return [];
  const start = cash.short_from < today ? today : cash.short_from;
  if (start < from || start > to) return [];
  return [{ id: `ledger:short:${start}`, title: `Faltan ${cash.missing} para ${cash.cushion_cents ? "no tocar el colchón" : "no quedarse en rojo"}`, start, all_day: true, kind: "deadline",
    priority: daysBetween(today, start) <= 7 ? "urgent" : "high", path: "#/prevision", url: appLink("#/prevision"), detail: `El ${cash.lowest.date} quedarían ${cash.lowest.amount}` }];
}

/** Tell Kafka that a paper is paid, with the movement that proves it. */
export async function closePaper({ deadline, tx_id = "" }) {
  const out = await callApp("kafka", "deadline_update", { deadline, state: "done" });
  if (!out.ok) fail(`Kafka no lo ha cerrado: ${out.error}`, { status: 502 });
  const saved = getSetting(PAPERS, null);
  if (saved) setSetting(PAPERS, { ...saved, items: saved.items.filter((p) => p.id !== deadline) });
  return { ok: true, deadline, tx_id };
}

export function installCashRoutes(app) {
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  app.get("/api/cash", wrap(async (req, res) => res.json(await cashLine(req.query))));
  app.get("/api/cash/settings", (req, res) => res.json(cashSettings()));
  app.put("/api/cash/settings", (req, res) => res.json(updateCashSettings(req.body || {})));
  app.post("/api/cash/papers/close", wrap(async (req, res) => res.json(await closePaper(z.object({ deadline: z.string().min(1).max(80), tx_id: z.string().max(80).default("") }).parse(req.body || {})))));
}

export const CASH_TOOLS = [
  tool("cash_line", "Day-by-day money ahead, with the lowest day. ¿Llego a fin de mes, y a febrero?\nStarts from the balance at hand (savings apart) and adds subscriptions, repeating charges and income, invoices, the bills a mail asks to pay, the papers of Kafka with an amount, and the average of the rest. With `asked`, what is left cannot be said yet: tell the person what `told` holds and ask for what `asked` names (money_say); never say how much is missing. Says the lowest day, the first day under the cushion, how much is missing and what could cover it. scenario_id shows it with a what-if scenario.\nSinónimos: caja, tesorería, me llega el dinero, saldo futuro, números rojos, cuándo me quedo sin dinero",
    cashInput, RO, async (a) => { const { days, without, ...rest } = await cashLine(a); return { ...rest, weekly: days.filter((_, i) => i % 7 === 0), ...(without ? { without_scenario: without.lowest } : {}) }; }),
  tool("cash_settings", "Which accounts the cash line counts and its cushion. Qué cuentas mira la caja y el colchón.\ncushion: amount that should always remain. accounts: account ids (empty: all but savings). daily: whether to spread the average of the rest of the spending.\nSinónimos: colchón, mínimo en la cuenta, avisar si bajo de",
    z.object({ cushion: z.union([z.string(), z.number()]).optional(), accounts: z.array(z.string()).optional(), daily: z.boolean().optional() }), { idempotentHint: true },
    (a) => updateCashSettings({ ...(a.accounts ? { accounts: a.accounts } : {}), ...(a.daily === undefined ? {} : { daily: a.daily }), ...(a.cushion === undefined ? {} : { cushion_cents: centsOf(a.cushion) }) })),
];
function centsOf(value) {
  const n = typeof value === "number" ? Math.round(value * 100) : Math.round(Number(String(value).replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".")) * 100);
  return Number.isFinite(n) && n >= 0 ? n : fail("El colchón no es un importe.");
}
