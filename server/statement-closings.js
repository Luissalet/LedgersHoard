import { z } from "zod";
import { db, now, transaction, uid } from "./db.js";
import { getAccount } from "./accounts.js";
import { compareStatement, statementCheckInput } from "./balance-check.js";
import { fail, RO, tool } from "./agent-helpers.js";

const filter = z.object({ id: z.string().optional(), account_id: z.string().optional() });
const select = `SELECT c.*, a.name AS account_name, a.currency AS current_currency
  FROM statement_closings c JOIN accounts a ON a.id = c.account_id`;

function summary(row) {
  const id = encodeURIComponent(row.id);
  return { ...row, saved_difference_cents: row.statement_cents - row.saved_recorded_cents,
    uri: `hoard://ledger/statement-close/${id}`, closing_path: `/#/cuentas?statement=${id}`,
    csv_path: `/api/statement-closings/${id}/movements.csv` };
}

export function getStatementClosing(id) {
  const row = db().prepare(`${select} WHERE c.id = ?`).get(id);
  if (!row) fail("Statement closing not found.", { status: 404 });
  const result = summary(row);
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

export function installStatementClosingRoutes(app) {
  app.post("/api/statement-closings", (req, res) => res.status(201).json(saveStatementClosing(req.body)));
  app.get("/api/statement-closings", (req, res) => res.json(listStatementClosings(filter.parse(req.query))));
  app.get("/api/statement-closings/:id", (req, res) => res.json(getStatementClosing(req.params.id)));
}

export const STATEMENT_CLOSING_TOOLS = [
  tool("save_statement_closing", "Save a statement closing. Guardar cierre de extracto.\nKeep one closing per account and date, with the bank amount and latest comparison.\nSinónimos: guardar cuadre, registrar saldo de cierre, cierre de cuenta",
    statementCheckInput, { idempotentHint: true }, saveStatementClosing),
  tool("statement_closings", "List saved statement closings. Consultar cierres de extractos.\nUse the ID for a current comparison and supporting documents.\nSinónimos: historial de cierres, ver cierre de extracto, descuadre de una cuenta",
    filter, RO, ({ id, account_id }) => id ? getStatementClosing(id) : listStatementClosings({ account_id })),
];
