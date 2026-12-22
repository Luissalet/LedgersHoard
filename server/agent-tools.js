// Tools exposed to the assistant. One list drives /api/agent/call and the
// MCP bridge (server/mcp.js). Descriptions end with a "Sinónimos:" line of
// Spanish words for the client's tool index.
import { z } from "zod";
import * as accounts from "./accounts.js";
import * as categories from "./categories.js";
import * as entries from "./entries.js";
import * as reports from "./reports.js";
import { recurringCandidates } from "./recurring.js";
import { spendingAnomalies } from "./anomalies.js";
import * as forecasts from "./forecast.js";
import { previewImport, commitImport, importDetails, mappingSchema, movementImports } from "./imports.js";
import { parseAmount, formatCents } from "./money.js";
import { parseDate, today, thisMonth, isMonth, addMonths } from "./dates.js";
import { fail, monthField, amountField, resolveAccountOrFail, resolveCategoryOrFail, parseAmountOrFail, signedAmount, present, tool, RO } from "./agent-helpers.js";
import { MAIL_TOOLS, MAIL_INSTRUCTIONS } from "./mail-tools.js";
import { RECEIVABLE_TOOLS, RECEIVABLE_INSTRUCTIONS } from "./receivable-tools.js";
import { alertSettings, updateAlertSettings, sweepAll } from "./alerts.js";
import { FAMILY_TOOLS, FAMILY_INSTRUCTIONS } from "./family-tools.js";
import { CATEGORY_RULE_TOOLS, CATEGORY_RULE_INSTRUCTIONS } from "./category-rule-tools.js";
import { MATERIAL_TOOLS } from "./family-materials.js";
import { CASH_TOOLS } from "./cash.js";
import { KNOWN_TOOLS } from "./known.js";
import { UNDO_TOOLS } from "./undo.js";
import { settleForeign } from "./mail-engine.js";

const BASE_INSTRUCTIONS = `Ledger's Hoard is the user's household ledger (accounts, categories, entries, budgets, CSV imports). Amounts are integer cents in tool results; format them for the user as "12,50 €".
Read before you write: call list_accounts and list_categories once per session before add_entry, transfer or set_budget.
If the user names an account, pass that exact account in add_entry or transfer. On a missing-account error, reread the user's request before asking; never ask for an account already supplied.
Accounts are created with upsert_account (idempotent by name, case/accent-insensitive). If add_entry or transfer report that there are no accounts, call upsert_account first and retry. When exactly one account exists, add_entry uses it without asking.
Never guess an amount, a date or an account. If the user did not say the amount, ask. Negative = expense, positive = income.
When an account or category is ambiguous the tool returns candidates: ask the user which one instead of picking. Create a category only when the user asks for it (create_category: true).
After add_entry, update_entry or transfer, report the stored entry back verbatim (date, amount, account, category, counterparty).
Never report an account balance read before a write as the balance after it. If the write reply was lost or the user asks for the latest balance, call balance after the write and use that result.
Months are YYYY-MM, dates are YYYY-MM-DD. Default month is the current one. delete_entry is irreversible: confirm first.
Imports: run import_csv_preview, show the mapping and the duplicate count, and only then import_csv_commit with the same csv and mapping. Duplicates are skipped by hash, so committing twice is safe.
Forecasts: use cash_forecast for what-if questions. Saved scenarios are assumptions, never recorded entries; a recurring candidate is not automatically a confirmed future charge.
Anomalies: spending_anomalies answers "did they charge me twice?" or "anything odd this month?"; report each finding with its date, amount and the merchant's usual amount, and never call it fraud or an error.`;
export const AGENT_INSTRUCTIONS = `${BASE_INSTRUCTIONS}\n${MAIL_INSTRUCTIONS}\n${RECEIVABLE_INSTRUCTIONS}\n${FAMILY_INSTRUCTIONS}\n${CATEGORY_RULE_INSTRUCTIONS}`;

export const LINK_HEALTH = "ledger_link_health";

export const TOOLS = [
  tool(LINK_HEALTH,
    "Check the HTTP tool connection. Comprobar la conexión HTTP de herramientas.\nSinónimos: sonda HTTP, salud del enlace",
    z.strictObject({}), RO, () => ({ ok: true, app: "ledger", status: "ready" })),

  tool("list_accounts",
    "List accounts with currency and balance; call before adding entries.\nList the user's accounts (cash, bank, card, savings, other) with currency and current balance in cents. Call before adding entries.\nSinónimos: cuentas, saldo, banco, efectivo, tarjeta, ahorros, cuánto tengo, dinero en el banco",
    z.object({ include_archived: z.boolean().default(false) }), RO,
    ({ include_archived }) => ({ accounts: accounts.accountBalances().filter((a) => include_archived || !a.archived).map((a) => ({ ...a, balance_text: formatCents(a.balance, a.currency === "EUR" ? "€" : a.currency) })) })),

  tool("upsert_account",
    'Create an account or update the one with that name (idempotent).\nCreate an account, or update the one with the same name (case/accent-insensitive). type: cash|bank|card|savings|other (default bank). currency defaults to EUR. opening_balance as text ("150", "1.200,50"): the real balance when you start tracking. Idempotent: calling it again with the same name updates only the fields you pass. Returns { created, account }.\nSinónimos: crear cuenta, nueva cuenta, cuenta de efectivo, cuenta del banco, tarjeta, cuenta de ahorro, saldo inicial, renombrar cuenta, archivar cuenta',
    z.object({
      name: z.string().trim().min(1).max(80),
      type: z.enum(accounts.ACCOUNT_TYPES).optional(),
      currency: z.string().trim().length(3).optional(),
      opening_balance: amountField.optional(),
      archived: z.boolean().optional(),
    }), { idempotentHint: true },
    (a) => {
      const input = { name: a.name };
      if (a.type) input.type = a.type;
      if (a.currency) input.currency = a.currency.toUpperCase();
      if (a.archived !== undefined) input.archived = a.archived;
      if (a.opening_balance !== undefined) {
        const cents = parseAmount(a.opening_balance);
        if (cents === null) fail(`Saldo inicial no reconocido: "${a.opening_balance}".`);
        input.opening_balance = cents;
      }
      const out = accounts.upsertAccount(input);
      const balance = accounts.accountBalance(out.account.id);
      return { ...out, account: { ...out.account, balance, balance_text: formatCents(balance) } };
    }),

  tool("list_categories",
    "List expense and income categories with budget and colour.\nList expense and income categories with monthly budget (cents) and colour. Call before add_entry to pick the right category name.\nSinónimos: categorías, tipos de gasto, presupuesto por categoría, comida, casa, transporte, ocio, nómina",
    z.object({ kind: z.enum(["expense", "income"]).optional(), include_archived: z.boolean().default(false) }), RO,
    ({ kind, include_archived }) => ({ categories: categories.listCategories({ includeArchived: include_archived }).filter((c) => !kind || c.kind === kind) })),

  tool("add_entry",
    "Record a money movement: amount as text, account and category by name.\nRecord a money movement. If there are no accounts the error says to call upsert_account first. Returns the stored entry with the resolved account and category; repeat it to the user verbatim.\nSinónimos: apuntar, anotar, gasto, ingreso, he pagado, he gastado, me han pagado, nómina, compra, registrar movimiento, añadir gasto",
    z.object({
      amount: amountField.describe("Text parsed as the user wrote it (\"12,50\", \"1.234,56\", \"-3\")"),
      kind: z.enum(["expense", "income", "auto"]).default("auto").describe("expense (stored negative), income (positive) or auto (sign from the text; a positive amount with an income category is income, otherwise expense)"),
      date: z.string().optional().describe("YYYY-MM-DD or DD/MM/YYYY; default today"),
      account: z.string().optional().describe("Account name or id, fuzzy (accent-insensitive, unique prefix). Required whenever the user names an account; copy their choice here. Omit only if they did not name one and there is exactly one account."),
      category: z.string().optional().describe("Category name (fuzzy) or id; a new one is created only if create_category is true"),
      create_category: z.boolean().default(false),
      counterparty: z.string().max(200).default("").describe("Shop, person or payer"),
      note: z.string().max(2000).default(""),
      tags: z.array(z.string().max(40)).max(20).default([]),
    }), {},
    (a) => {
      const date = a.date ? parseDate(a.date) || fail(`Fecha no válida: "${a.date}".`) : today();
      const cents = parseAmountOrFail(a.amount);
      const account = resolveAccountOrFail(a.account);
      const kindHint = a.kind === "auto" ? (cents < 0 ? "expense" : null) : a.kind;
      const category = resolveCategoryOrFail(a.category, { kind: kindHint, create: a.create_category });
      const entry = entries.createEntry({
        date, amount_cents: signedAmount(cents, a.kind, category), account_id: account.id, category_id: category?.id || null,
        counterparty: a.counterparty, note: a.note, tags: a.tags, source: "agent",
      });
      const balance = accounts.accountBalance(account.id);
      return { entry: present(entry), account: { id: account.id, name: account.name, balance, balance_text: formatCents(balance) }, category: category ? { id: category.id, name: category.name, kind: category.kind } : null };
    }),

  tool("list_entries",
    "List entries with filters: dates, account, category, text, tag.\nList entries with filters: from/to (YYYY-MM-DD), account (name or id), category (name or id, or 'none'), text (counterparty/note), tag, limit (max 200), order asc|desc. Amounts in cents, negative = expense.\nSinónimos: movimientos, listar gastos, qué he gastado, extracto, historial, últimos movimientos, gastos de este mes",
    z.object({
      from: z.string().optional(), to: z.string().optional(), account: z.string().optional(), category: z.string().optional(),
      text: z.string().max(200).optional(), tag: z.string().max(40).optional(),
      limit: z.number().int().min(1).max(200).default(50), offset: z.number().int().min(0).default(0),
      order: z.enum(["asc", "desc"]).default("desc"),
    }), RO,
    (a) => {
      const filter = { ...a };
      if (a.account) filter.account = resolveAccountOrFail(a.account).id;
      if (a.category && a.category !== "none") filter.category = resolveCategoryOrFail(a.category).id;
      const out = entries.listEntries(filter);
      return { ...out, items: out.items.map(present) };
    }),

  tool("search_entries",
    "Free-text search over counterparty, note, tags and category name. Optional from/to and limit (max 200).\nSinónimos: buscar movimiento, encontrar gasto, cuándo pagué, buscar por concepto, buscar tienda",
    z.object({ query: z.string().trim().min(1).max(200), from: z.string().optional(), to: z.string().optional(), limit: z.number().int().min(1).max(200).default(50) }), RO,
    (a) => { const out = entries.listEntries({ text: a.query, from: a.from, to: a.to, limit: a.limit }); return { ...out, items: out.items.map(present) }; }),

  tool("summary",
    "Monthly summary: income, expense, net, per category and account.\nMonthly summary (month YYYY-MM, default current): income, expense, net, per category spent vs budget with its last twelve months (history, cents, this month last) and what a month usually takes (usual), and per account balance. Transfers are excluded from totals.\nSinónimos: resumen del mes, cuánto llevo gastado, balance, cómo voy, cuánto he ingresado, gastos del mes",
    z.object({ month: monthField }), RO,
    ({ month }) => { const s = reports.summary(month || thisMonth()); return { ...s, income_text: formatCents(s.income), expense_text: formatCents(s.expense), net_text: formatCents(s.net) }; }),

  tool("budget_status",
    "Budget check for a month: spent, left, over flag per category. Presupuesto del mes.\nBudget check for a month (default current), optionally for one category: per expense category budget, spent, left (remaining), pct and over flag, plus a one-line verdict. Cents.\nSinónimos: presupuesto, me paso, cuánto me queda, límite de gasto, voy bien, presupuesto de comida",
    z.object({ month: monthField, category: z.string().optional().describe("Category name or id; omit for all") }), RO,
    ({ month, category }) => {
      const status = reports.budgetStatus(month || thisMonth());
      if (!category) return { ok: true, ...status };
      const cat = resolveCategoryOrFail(category, { kind: "expense" });
      const only = status.categories.filter((c) => c.id === cat.id);
      const left = only.length && only[0].budget != null ? only[0].remaining : null;
      return { ok: true, ...status, categories: only, verdict: only.length && only[0].budget != null
        ? `${status.month}: ${cat.name} ${only[0].over ? "superado" : "dentro de presupuesto"}, gastado ${formatCents(only[0].spent)} de ${formatCents(only[0].budget)} (${left >= 0 ? "queda" : "te pasas en"} ${formatCents(Math.abs(left))}).`
        : `${status.month}: ${cat.name} no tiene presupuesto; gastado ${formatCents(only[0]?.spent || 0)}.` };
    }),

  tool("month_compare",
    "Compare a month with the previous one and the 3-month average, in total and per category. Comparar meses.\nmonth YYYY-MM (default current). For the month in progress the previous month is cut at the same day. Each category has spent, previous, previous_same_day, average and deltas (cents), sorted by the biggest change; verdict is one line.\nSinónimos: comparar con el mes pasado, gasto más que el mes anterior, en qué gasto más, diferencia con la media, evolución por categoría",
    z.object({ month: monthField }), RO,
    ({ month }) => { const m = month || thisMonth(); if (!isMonth(m)) fail("Mes no válido (YYYY-MM)."); return reports.monthCompare(m); }),

  tool("alert_settings",
    "Read or change when Ledger warns: days before a renewal, budget warnings. Avisos.\nWithout arguments returns the settings. renew_days: days before a monthly or weekly renewal (0 = never); renew_days_yearly: days before a yearly one; budget: warn about budgets; budget_warn_pct: early warning at that % of a budget (0 = only when it is passed). Changing them checks the alerts at once.\nSinónimos: avisos, recordatorio de renovación, avisarme antes de cobrar, aviso de presupuesto, alertas de gasto",
    z.object({ renew_days: z.number().int().min(0).max(30).optional(), renew_days_yearly: z.number().int().min(0).max(60).optional(), budget: z.boolean().optional(), budget_warn_pct: z.number().int().min(0).max(99).optional() }), { idempotentHint: true },
    async (a) => {
      const patch = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));
      if (!Object.keys(patch).length) return { settings: alertSettings() };
      const settings = updateAlertSettings(patch);
      return { settings, alerts_created: await sweepAll() };
    }),

  tool("months_report",
    "Per-month income, expense and net between from and to (YYYY-MM, inclusive). Defaults to the last 12 months.\nSinónimos: informe mensual, evolución, comparar meses, cuánto gasto al mes, histórico, tendencia",
    z.object({ from: monthField, to: monthField }), RO,
    ({ from, to }) => {
      const end = to || thisMonth();
      const start = from || addMonths(end, -11);
      if (!isMonth(start) || !isMonth(end) || start > end) fail("Rango de meses no válido.");
      return { from: start, to: end, months: reports.monthsReport(start, end) };
    }),

  tool("recurring_candidates",
    "Find likely recurring payments and observed amount changes.\nRead-only monthly/quarterly candidates with dated evidence and baseline_occurrences. price_change means charged amount changed, not proof of a tariff or subscription; a variable bill's cause is unknown. Report those limits and cite exact dates/amounts. Defaults to the last 18 months.\nSinónimos: pagos recurrentes, suscripciones, recibos periódicos, cuotas, qué ha subido de precio, gastos fijos, renovaciones",
    z.object({ to: monthField, months: z.number().int().min(3).max(60).default(18) }), RO,
    (a) => recurringCandidates(a)),

  tool("spending_anomalies",
    "Flag recent charges that break their merchant's own pattern.\nRead-only. Compares recent expenses with earlier charges of the same counterparty in the same account and returns items with kind (duplicate, amount_spike, extra_charge, new_merchant_large), reason, severity and evidence entry ids. Signals to review, not proof of fraud or a billing error: cite dates and amounts, never assert a cause.\nSinónimos: cargos raros, cobros duplicados, cobro doble, me han cobrado dos veces, gasto anormal, algo fuera de lo normal, anomalías, cargo sospechoso, revisar cargos",
    z.object({ to: monthField.describe("Last month (YYYY-MM) of the window: recent_days are counted back from the end of this month; default the current month"), months: z.number().int().min(3).max(36).default(12).describe("Months of earlier history compared against (default 12)"),
      recent_days: z.number().int().min(1).max(365).default(45).describe("Only charges in the last N days (default 45) are checked. kind rules: duplicate = same amount again within 3 days; amount_spike = ≥1.8× the merchant's median and ≥10 € above it, needs 3 earlier charges; extra_charge = a once-a-month merchant charged twice in a month; new_merchant_large = first charge in the window, ≥150 € and ≥4× the median expense"), account: z.string().optional().describe("Limit to one account (id or name)") }), RO,
    ({ account, ...a }) => spendingAnomalies({ ...a, account_id: account ? resolveAccountOrFail(account).id : null })),

  tool("list_scenarios",
    "List saved cash-flow what-if scenarios and their assumptions.\nSinónimos: escenarios, simulaciones guardadas, planes futuros",
    z.object({}), RO, () => ({ scenarios: forecasts.listScenarios() })),

  tool("create_scenario",
    "Create a named cash-flow what-if scenario, without changing transactions.\nSinónimos: crear escenario, nueva simulación, plan de gastos futuros",
    z.object({ name: z.string().trim().min(1).max(100) }), {},
    (a) => forecasts.createScenario(a)),

  tool("get_scenario",
    "Read a saved scenario and the ids of its assumptions.\nSinónimos: ver escenario, detalles de simulación, supuestos guardados",
    z.object({ scenario_id: z.string().min(1) }), RO,
    ({ scenario_id }) => forecasts.getScenario(scenario_id) || fail("Escenario no encontrado.", { status: 404 })),

  tool("add_scenario_line",
    "Add a one-time, monthly or quarterly cash-flow assumption to a scenario.\nSigned amount as text: positive income, negative expense. No real transaction is created.\nSinónimos: añadir supuesto, gasto futuro, ingreso previsto, pago mensual, simulación",
    z.object({ scenario_id: z.string().min(1), account: z.string().min(1), label: z.string().trim().min(1).max(120),
      amount: amountField, start_month: z.string().refine(isMonth), end_month: z.string().refine(isMonth).nullable().optional(),
      cadence: z.enum(["once", "monthly", "quarterly"]).default("once") }), {},
    (a) => forecasts.addScenarioLine(a.scenario_id, { account_id: resolveAccountOrFail(a.account).id,
      label: a.label, amount_cents: parseAmountOrFail(a.amount), start_month: a.start_month,
      end_month: a.end_month ?? null, cadence: a.cadence })),

  tool("update_scenario_line",
    "Edit a saved what-if assumption by id without changing recorded entries.\nSinónimos: corregir supuesto, cambiar gasto futuro, editar previsión",
    z.object({ scenario_id: z.string().min(1), line_id: z.string().min(1), account: z.string().optional(),
      label: z.string().trim().min(1).max(120).optional(), amount: amountField.optional(),
      start_month: z.string().refine(isMonth).optional(), end_month: z.string().refine(isMonth).nullable().optional(),
      cadence: z.enum(["once", "monthly", "quarterly"]).optional() }), { idempotentHint: true },
    (a) => {
      const patch = {};
      if (a.account) patch.account_id = resolveAccountOrFail(a.account).id;
      if (a.label !== undefined) patch.label = a.label;
      if (a.amount !== undefined) patch.amount_cents = parseAmountOrFail(a.amount);
      if (a.start_month !== undefined) patch.start_month = a.start_month;
      if (a.end_month !== undefined) patch.end_month = a.end_month;
      if (a.cadence !== undefined) patch.cadence = a.cadence;
      return forecasts.updateScenarioLine(a.scenario_id, a.line_id, patch) || fail("Supuesto no encontrado.", { status: 404 });
    }),

  tool("delete_scenario_line",
    "Remove a saved what-if assumption by id; recorded entries remain unchanged.\nSinónimos: quitar supuesto, borrar gasto previsto, eliminar simulación",
    z.object({ scenario_id: z.string().min(1), line_id: z.string().min(1) }), { destructiveHint: true, idempotentHint: true },
    ({ scenario_id, line_id }) => ({ ok: forecasts.deleteScenarioLine(scenario_id, line_id) })),

  tool("cash_forecast",
    "Project monthly balances from recorded data and an optional saved scenario.\nHorizon 1–24 months. Lines show their origin; no scenario means only recorded balances.\nSinónimos: previsión, futuro, proyección de saldo, qué pasaría si, simular gastos, flujo de caja",
    z.object({ scenario_id: z.string().optional(), from: z.string().refine(isMonth).optional(), months: z.number().int().min(1).max(24).default(6) }), RO,
    (a) => forecasts.forecast(a)),

  tool("compare_cash_forecasts",
    "Compare two cash-flow scenarios by month, account and currency.\nOmit either id for recorded balances. Returns B minus A monthly and cumulative differences, plus both assumption lists. No currency conversion or real entries.\nSinónimos: comparar escenarios, diferencia entre previsiones, alternativa de gastos",
    z.object({ scenario_id: z.string().optional(), comparison_id: z.string().optional(), from: z.string().refine(isMonth).optional(), months: z.number().int().min(1).max(24).default(6) }), RO,
    (a) => forecasts.compareForecasts(a)),

  tool("balance",
    "Balance of one account (or all) at a date.\nBalance of one account (name or id) at a date (YYYY-MM-DD, default today), opening balance included. Without account returns every account.\nSinónimos: saldo, cuánto tengo, dinero en la cuenta, saldo del banco, saldo en efectivo",
    z.object({ account: z.string().optional(), at: z.string().optional() }), RO,
    ({ account, at }) => {
      const date = at ? parseDate(at) || fail(`Fecha no válida: "${at}".`) : today();
      if (!account) return { at: date, accounts: accounts.accountBalances(date).map((a) => ({ ...a, balance_text: formatCents(a.balance) })) };
      const acc = resolveAccountOrFail(account);
      const balance = accounts.accountBalance(acc.id, date);
      return { at: date, account: { id: acc.id, name: acc.name, currency: acc.currency }, balance, balance_text: formatCents(balance) };
    }),

  tool("update_entry",
    "Edit an existing entry by id; only provided fields change.\nEdit an existing entry by id: amount (text), kind, date, account, category, counterparty, note, tags. Only provided fields change.\nSinónimos: corregir, cambiar importe, editar movimiento, modificar gasto, poner categoría, mover a otra cuenta",
    z.object({
      id: z.string().min(1), amount: amountField.optional(), kind: z.enum(["expense", "income", "auto"]).default("auto"),
      date: z.string().optional(), account: z.string().optional(), category: z.string().nullable().optional(), create_category: z.boolean().default(false),
      counterparty: z.string().max(200).optional(), note: z.string().max(2000).optional(), tags: z.array(z.string().max(40)).max(20).optional(),
    }), { idempotentHint: true },
    (a) => {
      const current = entries.getEntry(a.id) || fail("El movimiento no existe.", { status: 404 });
      const patch = {};
      if (a.date) patch.date = parseDate(a.date) || fail(`Fecha no válida: "${a.date}".`);
      if (a.account) patch.account_id = resolveAccountOrFail(a.account).id;
      let category;
      if (a.category === null) { patch.category_id = null; category = null; }
      else if (a.category) { category = resolveCategoryOrFail(a.category, { create: a.create_category }); patch.category_id = category.id; }
      else category = current.category_id ? categories.getCategory(current.category_id) : null;
      if (a.amount !== undefined) patch.amount_cents = signedAmount(parseAmountOrFail(a.amount), a.kind, category);
      else if (a.kind !== "auto") patch.amount_cents = signedAmount(current.amount_cents, a.kind, category);
      for (const k of ["counterparty", "note", "tags"]) if (a[k] !== undefined) patch[k] = a[k];
      return { entry: present(entries.updateEntry(a.id, patch)) };
    }),

  tool("delete_entry",
    "Delete an entry by id. Irreversible; both halves of a transfer are removed. Confirm with the user first.\nSinónimos: borrar, eliminar movimiento, quitar gasto, deshacer apunte",
    z.object({ id: z.string().min(1) }), { destructiveHint: true, idempotentHint: true },
    ({ id }) => { const entry = entries.getEntry(id) || fail("El movimiento no existe.", { status: 404 }); entries.deleteEntry(id); return { deleted: present(entry) }; }),

  tool("upsert_category",
    "Create or update a category by name: kind, budget, colour, parent.\nCreate a category or update it by name/id: kind (expense|income), monthly_budget (text amount or null), color, parent (name or id), archived. Idempotent on name.\nSinónimos: crear categoría, nueva categoría, renombrar categoría, archivar categoría, subcategoría",
    z.object({
      name: z.string().trim().min(1).max(80), new_name: z.string().trim().min(1).max(80).optional(), kind: z.enum(["expense", "income"]).optional(),
      monthly_budget: amountField.nullable().optional(), color: z.string().max(20).nullable().optional(), parent: z.string().nullable().optional(), archived: z.boolean().optional(),
      rollover: z.boolean().optional().describe("What is left of the budget goes on to the next month"),
    }), { idempotentHint: true },
    (a) => {
      const patch = {};
      if (a.kind) patch.kind = a.kind;
      if (a.color !== undefined) patch.color = a.color;
      if (a.archived !== undefined) patch.archived = a.archived;
      if (a.rollover !== undefined) patch.rollover = a.rollover;
      if (a.monthly_budget !== undefined) patch.monthly_budget = a.monthly_budget === null ? null : Math.abs(parseAmountOrFail(a.monthly_budget));
      if (a.parent !== undefined) patch.parent_id = a.parent === null ? null : resolveCategoryOrFail(a.parent).id;
      const { category, candidates } = categories.resolveCategory(a.name);
      if (!category && candidates.length && !a.kind) fail(`Categoría "${a.name}" ambigua: ${candidates.join(", ")}.`, { candidates });
      if (category) return { created: false, category: categories.updateCategory(category.id, { ...patch, ...(a.new_name ? { name: a.new_name } : {}) }) };
      return { created: true, category: categories.createCategory({ name: a.name, ...patch }) };
    }),

  tool("set_budget",
    'Set the monthly budget of an expense category (null removes it).\nSet the monthly budget of an expense category (category name or id, amount as text like "250" or "250,00"; null removes it). rollover: what is left goes on to the next month (or stops doing it). Returns the category and the current month status, with what it carries.\nSinónimos: pasar lo que sobra al mes siguiente, presupuesto, límite mensual, poner presupuesto, tope de gasto, quiero gastar como máximo',
    z.object({ category: z.string().min(1), amount: amountField.nullable().optional(), rollover: z.boolean().optional() }), { idempotentHint: true },
    ({ category, amount, rollover }) => {
      const cat = resolveCategoryOrFail(category, { kind: "expense" });
      if (cat.kind !== "expense") fail("Solo las categorías de gasto tienen presupuesto.");
      if (amount === undefined && rollover === undefined) fail("Falta el importe, o decir si lo que sobra pasa al mes siguiente (rollover).");
      const updated = categories.updateCategory(cat.id, {
        ...(amount === undefined ? {} : { monthly_budget: amount === null ? null : Math.abs(parseAmountOrFail(amount)) }), ...(rollover === undefined ? {} : { rollover }) });
      const status = reports.budgetStatus(thisMonth()).categories.find((c) => c.id === cat.id);
      return { category: updated, status };
    }),

  tool("import_csv_preview",
    "Analyse a bank statement CSV and propose a column mapping; nothing written.\nAnalyse bank statement CSV text (; or , separated, quoted fields, DD/MM/YYYY or YYYY-MM-DD dates, Spanish decimal comma, optional debit/credit columns). OFX/QFX text is read too. Returns columns, guessed mapping (date, amount or debit+credit, description, counterparty, decimal), 20 sample rows, duplicates, and payments already recorded from mail (rows_matched_mail) or typed by hand in that account (rows_matched_manual): joined, not added. Nothing is written.\nSinónimos: importar extracto, csv del banco, ofx, qfx, previsualizar importación, extracto bancario, cargar movimientos",
    z.object({ csv: z.string().min(1), mapping: mappingSchema.optional(), account: z.string().optional() }), RO,
    ({ csv, mapping, account }) => previewImport({ csv, mapping, account_id: account ? resolveAccountOrFail(account).id : "" })),

  tool("import_movements",
    "Open an import batch and list its movements. Consultar movimientos de un extracto.\nUse the batch ID returned by import_csv_commit. Each result includes the row outcome and the exact movement URI; use next_offset to continue. The statement object provides the account and period for compare_statement_balance or save_statement_closing.\nSinónimos: historial de importación, ver movimientos del extracto, abrir lote, revisar CSV importado",
    z.object({ id: z.string().min(1), offset: z.number().int().nonnegative().default(0) }), RO,
    ({ id, offset }) => importDetails(id, offset) || fail("No existe esa importación.", { status: 404 })),

  tool("movement_imports",
    "Find the imported statement behind a movement. Ver extracto de origen.\nUse entry_id to get the import batches linked to a movement, including their exact family addresses.\nSinónimos: extracto de origen, procedencia bancaria, importación de un movimiento, abrir extracto de un cargo",
    z.object({ entry_id: z.string().min(1) }), RO,
    ({ entry_id }) => ({ imports: movementImports(entry_id) })),

  tool("import_csv_commit",
    "Import CSV rows into an account with a mapping; duplicates skipped.\nImport CSV rows into an account (name or id) using the mapping from import_csv_preview. Rows whose hash (date|amount|description|account) already exists are skipped, so re-running is safe. A row that is a payment already recorded from mail or typed by hand keeps that one entry (bank date and amount win): matched_mail and matched_manual count them; matched_foreign, the charges a mail stated in another currency that got their amount from these rows. Also takes OFX/QFX text. Returns added/skipped counts and the first entries.\nSinónimos: importar, confirmar importación, cargar extracto, meter movimientos del banco",
    z.object({ csv: z.string().min(1), mapping: mappingSchema.optional(), account: z.string().min(1), filename: z.string().max(200).default(""), category: z.string().optional() }), { idempotentHint: true },
    async ({ csv, mapping, account, filename, category }) => {
      const acc = resolveAccountOrFail(account);
      const cat = category ? resolveCategoryOrFail(category) : null;
      const out = commitImport({ csv, mapping, account_id: acc.id, filename, category_id: cat?.id || null });
      const foreign = await settleForeign();
      return { ...out, matched_foreign: foreign.length, ...(foreign.length ? { foreign_entries: foreign.map(present) } : {}), account: { id: acc.id, name: acc.name }, entries: out.entries.map(present) };
    }),

  tool("transfer",
    'Move money between two accounts (two linked entries, not in totals).\nMove money between two accounts (names or ids): amount as text ("200"), date default today, note. Creates two linked entries excluded from income/expense totals.\nSinónimos: transferencia, traspaso, sacar dinero, pasar dinero, mover de cuenta, retirar del cajero, ingresar en el banco',
    z.object({ from_account: z.string().min(1), to_account: z.string().min(1), amount: amountField, date: z.string().optional(), note: z.string().max(2000).default("") }), {},
    (a) => {
      const from = resolveAccountOrFail(a.from_account);
      const to = resolveAccountOrFail(a.to_account);
      const date = a.date ? parseDate(a.date) || fail(`Fecha no válida: "${a.date}".`) : today();
      const out = entries.createTransfer({ from_account_id: from.id, to_account_id: to.id, amount_cents: Math.abs(parseAmountOrFail(a.amount)), date, note: a.note, source: "agent" });
      return { transfer_id: out.transfer_id, out: present(out.out), in: present(out.in) };
    }),

  ...MAIL_TOOLS,
  ...RECEIVABLE_TOOLS,
  ...FAMILY_TOOLS,
  ...CATEGORY_RULE_TOOLS,
  ...MATERIAL_TOOLS,
  ...CASH_TOOLS,
  ...KNOWN_TOOLS,
  ...UNDO_TOOLS,
];

export function findTool(name) {
  return TOOLS.find((t) => t.name === name);
}

export async function callTool(name, args) {
  const t = findTool(name);
  if (!t) throw Object.assign(new Error("Herramienta desconocida."), { status: 404 });
  return await t.run(t.schema.parse(args || {}));
}
