// What the ledger does not know yet and nobody can guess: how much there is in an account, and what comes in each month. With only the
// spending a mail tells, every sum ends below zero, and saying how much is missing would be an alarm about nothing. Until the
// person says it, Ledger tells what it knows and asks for the rest.
import { z } from "zod";
import { db, getSetting, now, setSetting } from "./db.js";
import { getAccount, listAccounts, updateAccount } from "./accounts.js";
import { RO, fail, resolveAccountOrFail, tool } from "./agent-helpers.js";
import { addMonths, monthRange, today as todayLocal } from "./dates.js";
import { parseAmount } from "./money.js";

const KEY = "money.known";
const FEW = 0.25;                        // income under a quarter of the spending is no income one lives on
const saved = () => ({ accounts: {}, income: null, ...getSetting(KEY, {}) });

const monthsBack = (today) => ({ from: monthRange(addMonths(today.slice(0, 7), -3)).from, to: today });

/** How much an account moved lately, and whether its balance rests on something: a starting balance, a statement, what the person said. */
function about(account, today, said) {
  const { from, to } = monthsBack(today);
  const sums = db().prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS balance, COALESCE(SUM(date >= ?), 0) AS lately FROM entries WHERE account_id = ? AND date <= ?`).get(from, account.id, to);
  const statement = db().prepare("SELECT 1 FROM import_statement_context WHERE account_id = ? AND statement_cents IS NOT NULL LIMIT 1").get(account.id);
  return { account, moves: sums.lately, any: sums.n, known: account.opening_balance !== 0 || !!said.accounts[account.id] || !!statement || sums.balance > 0 || (sums.n > 0 && sums.balance === 0) };
}

/** What has to be asked before saying how much will be left: { accounts, income }, or null when nothing is missing. */
export function askedMoney(today = todayLocal()) {
  const said = saved(), all = listAccounts({ includeArchived: false }).filter((a) => a.type !== "savings").map((a) => about(a, today, said));
  const used = all.filter((a) => a.any > 0);
  if (!used.length) return null;                                     // an empty ledger has nothing to foresee nor to alarm about
  const sum = (list) => list.reduce((n, a) => n + a.moves, 0), known = used.filter((a) => a.known), rest = used.filter((a) => !a.known);
  // a small account without its balance does not hide what the main one says
  const main = rest.filter((a) => a.moves * 5 >= sum(used)).sort((a, b) => b.moves - a.moves);   // and a purse with two movements is not worth a question
  const accounts = rest.length && sum(rest) >= sum(known) ? (main.length ? main : rest).map(({ account }) => ({ id: account.id, name: account.name, type: account.type, currency: account.currency })) : [];
  const { from, to } = monthsBack(today);
  const flow = db().prepare(`SELECT COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents END), 0) AS came, COALESCE(-SUM(CASE WHEN amount_cents < 0 THEN amount_cents END), 0) AS went,
    COUNT(DISTINCT substr(date, 1, 7)) AS months FROM entries WHERE transfer_id IS NULL AND date BETWEEN ? AND ?`).get(from, to);
  const pending = db().prepare("SELECT COUNT(*) AS n FROM receivable_balances WHERE status = 'pending'").get().n;
  const income = !said.income && flow.months > 2 && !pending && flow.came < flow.went * FEW;
  return accounts.length || income ? { accounts, income } : null;
}

/** «Hoy hay 1.240 € en la tarjeta»: the starting balance that makes it true. */
export function sayBalance({ account_id, amount_cents }, today = todayLocal()) {
  const account = getAccount(account_id) || fail("No existe esa cuenta.", { status: 404 });
  const moved = db().prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM entries WHERE account_id = ? AND date <= ?").get(account.id, today).s;
  const said = saved();
  setSetting(KEY, { ...said, accounts: { ...said.accounts, [account.id]: { cents: amount_cents, date: today, at: now() } } });
  return updateAccount(account.id, { opening_balance: amount_cents - moved });
}

/** What comes in each month and its day; 0 when nothing regular does. */
export function sayIncome({ amount_cents, day = 28 }) {
  const income = { cents: amount_cents, day: Math.min(28, Math.max(1, day)) };
  setSetting(KEY, { ...saved(), income });
  return income;
}

/** The income the person said, month by month, while the ledger does not see it arrive by itself. */
export function saidIncome(currency, from, to, today, seen) {
  const { income } = saved();
  if (!income?.cents || seen.length) return [];
  const out = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(m, 1)) {
    const date = `${m}-${String(income.day).padStart(2, "0")}`;
    const came = db().prepare("SELECT COALESCE(MAX(e.amount_cents), 0) AS most FROM entries e JOIN accounts a ON a.id = e.account_id WHERE a.currency = ? AND e.transfer_id IS NULL AND substr(e.date, 1, 7) = ?").get(currency, m).most;
    if (date >= from && date <= to && came < income.cents * 0.6) out.push({ kind: "income", label: "Lo que entra al mes", date, amount_cents: income.cents, source: "said:income", said: true });
  }
  return out;
}

const cents = (value) => { const c = parseAmount(String(value)); return c === null ? fail(`Importe no reconocido: "${value}".`) : c; };
const saying = z.object({ account_id: z.string().max(80).optional(), balance: z.union([z.string(), z.number()]).optional(), income: z.union([z.string(), z.number()]).optional(), day: z.coerce.number().int().min(1).max(31).optional() });

export function sayMoney(input, today = todayLocal()) {
  const { account_id, balance, income, day } = saying.parse(input || {});
  if (balance === undefined && income === undefined) fail("Falta cuánto hay en la cuenta (balance) o cuánto entra al mes (income).");
  if (balance !== undefined) sayBalance({ account_id, amount_cents: cents(balance) }, today);
  if (income !== undefined) sayIncome({ amount_cents: Math.abs(cents(income)), day });
  return { ok: true, asked: askedMoney(today) };
}

export function installKnownRoutes(app) {
  app.get("/api/money/asked", (req, res) => res.json({ asked: askedMoney() }));
  app.post("/api/money/say", (req, res) => res.json(sayMoney(req.body)));
}

export const KNOWN_TOOLS = [
  tool("money_asked", "What Ledger needs to know before it can say how much will be left. Qué falta saber para prever el dinero.\naccounts: the ones whose balance nobody has said; income: true when almost nothing comes in and nobody has said why. null: nothing is missing.\nSinónimos: falta el saldo, por qué no hay previsión",
    z.object({}), RO, () => ({ asked: askedMoney() })),
  tool("money_say", "Say how much there is today in an account, or what comes in each month. Decir el saldo de hoy.\naccount (name or id) with balance: today's balance; the starting balance is worked out from it. income: what comes in each month, with its day; 0 when nothing regular does. Only what the person says: never guess it.\nSinónimos: saldo de hoy, cuánto tengo, mi nómina, cobro al mes, poner el saldo",
    z.object({ account: z.string().optional(), balance: z.union([z.string(), z.number()]).optional(), income: z.union([z.string(), z.number()]).optional(), day: z.number().int().min(1).max(31).optional() }), { idempotentHint: true },
    ({ account, ...rest }) => sayMoney({ ...rest, ...(account ? { account_id: resolveAccountOrFail(account).id } : {}) })),
];
