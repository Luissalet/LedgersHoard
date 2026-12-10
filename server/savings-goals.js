import { z } from "zod";
import { db, now, transaction, uid } from "./db.js";
import { daysBetween, parseDate, today } from "./dates.js";
import { amountField, fail, parseAmountOrFail, RO, tool } from "./agent-helpers.js";

const day = z.string().transform((value, context) => {
  const date = parseDate(value);
  if (!date) context.addIssue({ code: "custom", message: "Use a valid date (YYYY-MM-DD)." });
  return date;
});
const goalFields = {
  name: z.string().trim().min(1),
  target: amountField,
  due_date: day.nullable().optional(),
};
const newGoal = z.object({
  ...goalFields,
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default("EUR"),
});
const goalPatch = z.object({ ...goalFields, archived: z.boolean() }).partial();
const contribution = z.object({ amount: amountField, date: day.optional(), note: z.string().trim().optional() });
const idField = z.string().min(1);
const goalSelect = `SELECT g.*, COALESCE(SUM(c.amount_cents), 0) AS saved_cents
  FROM savings_goals g LEFT JOIN savings_contributions c ON c.goal_id = g.id`;

function positiveTarget(value) {
  const cents = parseAmountOrFail(value);
  if (cents < 0) fail("The savings target must be positive.");
  return cents;
}

function presentGoal(row) {
  const remaining_cents = Math.max(0, row.target_cents - row.saved_cents);
  const currentDate = today();
  const due = row.due_date && daysBetween(currentDate, row.due_date);
  let monthly_cents = null;
  if (!remaining_cents) monthly_cents = 0;
  else if (due !== null && due >= 0) {
    const [year, month] = currentDate.split("-").map(Number);
    const [dueYear, dueMonth] = row.due_date.split("-").map(Number);
    const months = (dueYear - year) * 12 + dueMonth - month + 1;
    monthly_cents = Math.ceil(remaining_cents / months);
  }
  return { ...row, archived: Boolean(row.archived), remaining_cents, monthly_cents };
}

export function listSavingsGoals() {
  return db().prepare(`${goalSelect} GROUP BY g.id ORDER BY g.archived, g.due_date IS NULL, g.due_date, g.created_at`)
    .all().map(presentGoal);
}

export function getSavingsGoal(id) {
  const row = db().prepare(`${goalSelect} WHERE g.id = ? GROUP BY g.id`).get(id);
  if (!row) fail("Savings goal not found.", { status: 404 });
  const contributions = db().prepare("SELECT * FROM savings_contributions WHERE goal_id = ? ORDER BY date DESC, rowid DESC").all(id);
  return { ...presentGoal(row), contributions };
}

export function createSavingsGoal(input) {
  const goal = newGoal.parse(input);
  const id = uid();
  db().prepare("INSERT INTO savings_goals (id, name, target_cents, currency, due_date, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, goal.name, positiveTarget(goal.target), goal.currency, goal.due_date ?? null, now());
  return getSavingsGoal(id);
}

export function updateSavingsGoal(id, input) {
  const update = goalPatch.parse(input);
  return transaction(() => {
    const current = getSavingsGoal(id);
    db().prepare("UPDATE savings_goals SET name = ?, target_cents = ?, due_date = ?, archived = ? WHERE id = ?")
      .run(update.name ?? current.name, update.target === undefined ? current.target_cents : positiveTarget(update.target),
        update.due_date === undefined ? current.due_date : update.due_date, Number(update.archived ?? current.archived), id);
    return getSavingsGoal(id);
  });
}

export function addSavingsContribution(id, input) {
  const change = contribution.parse(input);
  return transaction(() => {
    if (!db().prepare("SELECT 1 FROM savings_goals WHERE id = ?").get(id)) fail("Savings goal not found.", { status: 404 });
    db().prepare("INSERT INTO savings_contributions (id, goal_id, amount_cents, date, note) VALUES (?, ?, ?, ?, ?)")
      .run(uid(), id, parseAmountOrFail(change.amount), change.date ?? today(), change.note ?? "");
    return getSavingsGoal(id);
  });
}

export function installSavingsRoutes(app) {
  app.get("/api/savings-goals", (req, res) => res.json(listSavingsGoals()));
  app.get("/api/savings-goals/:id", (req, res) => res.json(getSavingsGoal(req.params.id)));
  app.post("/api/savings-goals", (req, res) => res.status(201).json(createSavingsGoal(req.body)));
  app.patch("/api/savings-goals/:id", (req, res) => res.json(updateSavingsGoal(req.params.id, req.body)));
  app.post("/api/savings-goals/:id/contributions", (req, res) => res.status(201).json(addSavingsContribution(req.params.id, req.body)));
}

export const SAVINGS_TOOLS = [
  tool("savings_goals", "List savings goals and their balances. Consultar objetivos de ahorro.\nPass an ID to include its contribution history.\nSinónimos: metas de ahorro, cuánto llevo ahorrado, aportaciones al objetivo", z.object({ id: idField.optional() }), RO,
    ({ id }) => id ? getSavingsGoal(id) : listSavingsGoals()),
  tool("savings_goal_create", "Create a savings goal. Crear objetivo de ahorro.\nSet a target, currency and optional date. Does not move money.\nSinónimos: crear meta de ahorro, objetivo nuevo, poner una fecha al ahorro", newGoal, {}, createSavingsGoal),
  tool("savings_goal_update", "Change a savings goal. Editar objetivo de ahorro.\nEdit its name, target, deadline or archived state.\nSinónimos: cambiar meta de ahorro, editar fecha objetivo, archivar objetivo", goalPatch.extend({ id: idField }), { idempotentHint: true },
    ({ id, ...patch }) => updateSavingsGoal(id, patch)),
  tool("savings_goal_contribute", "Record a goal contribution. Registrar aportación a un objetivo.\nUse a negative amount to record a withdrawal. Account balances stay separate.\nSinónimos: aportar a una meta, apartar dinero, retirar del objetivo", contribution.extend({ id: idField }), {},
    ({ id, ...change }) => addSavingsContribution(id, change)),
];
