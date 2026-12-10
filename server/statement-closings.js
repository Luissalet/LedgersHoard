import { z } from "zod";
import { db, now, transaction, uid } from "./db.js";
import { getAccount } from "./accounts.js";
import { compareStatement, statementCheckInput } from "./balance-check.js";
import { fail, RO, tool } from "./agent-helpers.js";
import { txRef } from "./family.js";

const filter = z.object({ id: z.string().optional(), account_id: z.string().optional() });
const documentReviewInput = z.object({
  id: z.string(),
  documents: z.enum(["missing", "linked", "all"]).default("missing"),
  limit: z.coerce.number().int().positive().max(500).default(12),
  offset: z.coerce.number().int().nonnegative().default(0),
});
const select = `SELECT c.*, a.name AS account_name, a.currency AS current_currency
  FROM statement_closings c JOIN accounts a ON a.id = c.account_id`;

function summary(row) {
  const id = encodeURIComponent(row.id);
  return { ...row, saved_difference_cents: row.statement_cents - row.saved_recorded_cents,
    uri: `hoard://ledger/statement-close/${id}`, closing_path: `/#/cuentas?statement=${id}`,
    csv_path: `/api/statement-closings/${id}/movements.csv` };
}

export function getStatementClosing(id, { withComparison = true } = {}) {
  const row = db().prepare(`${select} WHERE c.id = ?`).get(id);
  if (!row) fail("Statement closing not found.", { status: 404 });
  const result = summary(row);
  if (!withComparison) return result;
  return { ...result, comparison: row.current_currency === row.currency
    ? compareStatement({ account_id: row.account_id, at: row.at, from: row.period_from, statement_balance: row.statement_cents / 100 })
    : null };
}

export function listStatementClosings({ account_id } = {}) {
  const rows = account_id
    ? db().prepare(`${select} WHERE c.account_id = ? ORDER BY c.at DESC, c.updated_at DESC`).all(account_id)
    : db().prepare(`${select} ORDER BY c.at DESC, c.updated_at DESC`).all();
  return { closings: rows.map(summary) };
}

export function saveStatementClosing(input) {
  return transaction(() => {
    const { account_id, at, from, currency, statement_cents, recorded_cents } = compareStatement(input);
    const ts = now();
    const row = db().prepare(`INSERT INTO statement_closings
      (id, account_id, at, period_from, currency, statement_cents, saved_recorded_cents, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, at) DO UPDATE SET period_from = excluded.period_from,
      currency = excluded.currency, statement_cents = excluded.statement_cents,
      saved_recorded_cents = excluded.saved_recorded_cents, updated_at = excluded.updated_at
      RETURNING *`).get(uid(), account_id, at, from, currency, statement_cents, recorded_cents, ts, ts);
    const account = getAccount(account_id);
    return summary({ ...row, account_name: account.name, current_currency: currency });
  });
}

export function statementDocumentReview(input) {
  const { id, documents, limit, offset } = documentReviewInput.parse(input);
  const { account_id, period_from, at } = getStatementClosing(id, { withComparison: false });
  const where = "WHERE account_id = ? AND date BETWEEN ? AND ? AND amount_cents < 0 AND transfer_id IS NULL";
  const args = [account_id, period_from, at];
  const { total, linked } = db().prepare(`SELECT COUNT(*) AS total, COUNT(CASE WHEN json_array_length(docs) > 0 THEN 1 END) AS linked FROM entries ${where}`).get(...args);
  const counts = { all: total, linked, missing: total - linked };
  const docFilter = { missing: " AND json_array_length(docs) = 0", linked: " AND json_array_length(docs) > 0", all: "" };
  const items = db().prepare(`SELECT id, date, counterparty, amount_cents, docs FROM entries ${where}${docFilter[documents]}
    ORDER BY date DESC, created_at DESC, id LIMIT ? OFFSET ?`).all(...args, limit, offset).map((entry) => ({
    ...entry, docs: JSON.parse(entry.docs), uri: txRef(entry.id),
    movement_path: `/#/movimientos?${new URLSearchParams({ tx: entry.id, account: account_id, from: period_from, to: at })}`,
  }));
  return { counts, items, limit, nextOffset: offset + limit < counts[documents] ? offset + limit : null };
}

export function installStatementClosingRoutes(app) {
  app.post("/api/statement-closings", (req, res) => res.status(201).json(saveStatementClosing(req.body)));
  app.get("/api/statement-closings", (req, res) => res.json(listStatementClosings(filter.parse(req.query))));
  app.get("/api/statement-closings/:id/document-review", (req, res) => res.json(statementDocumentReview({ ...req.query, id: req.params.id })));
  app.get("/api/statement-closings/:id", (req, res) => res.json(getStatementClosing(req.params.id)));
}

export const STATEMENT_CLOSING_TOOLS = [
  tool("save_statement_closing", "Save a statement closing. Guardar cierre de extracto.\nKeep one closing per account and date, with the bank amount and latest comparison.\nSinónimos: guardar cuadre, registrar saldo de cierre, cierre de cuenta",
    statementCheckInput, { idempotentHint: true }, saveStatementClosing),
  tool("statement_closings", "List saved statement closings. Consultar cierres de extractos.\nUse the ID for a current comparison and supporting documents.\nSinónimos: historial de cierres, ver cierre de extracto, descuadre de una cuenta",
    filter, RO, ({ id, account_id }) => id ? getStatementClosing(id) : listStatementClosings({ account_id })),
  tool("statement_document_review", "Review documents for a statement period. Revisar justificantes de gastos.\nLists expenses with or without a linked document and returns their family addresses.\nSinónimos: gastos sin justificante, revisar recibos, justificantes del cierre",
    documentReviewInput, RO, statementDocumentReview),
];
