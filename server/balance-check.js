import { z } from "zod";
import { getAccount, accountBalance } from "./accounts.js";
import { amountField, fail, RO, tool } from "./agent-helpers.js";
import { parseDate } from "./dates.js";
import { db } from "./db.js";
import { parseAmount } from "./money.js";

export const statementCheckInput = z.object({
  account_id: z.string(),
  at: z.string().describe("Closing date, inclusive"),
  from: z.string().optional().describe("First day to review, defaults to the first of the closing month"),
  statement_balance: amountField,
});

export function compareStatement(input) {
  const { account_id, at: closingDate, from: openingDate, statement_balance } = statementCheckInput.parse(input);
  const account = getAccount(account_id);
  if (!account) fail("Account not found.", { status: 404 });
  const at = parseDate(closingDate);
  if (!at) fail("Use a valid closing date.");
  const from = openingDate ? parseDate(openingDate) : `${at.slice(0, 7)}-01`;
  if (!from || from > at) fail("Use a valid start date on or before the closing date.");
  const statement_cents = parseAmount(statement_balance);
  if (statement_cents === null) fail("Use a valid statement balance.");
  const recorded_cents = accountBalance(account_id, at);
  const difference_cents = statement_cents - recorded_cents;
  const withDocuments = db().prepare(`SELECT id, date, counterparty, amount_cents, docs FROM entries
    WHERE account_id = ? AND date BETWEEN ? AND ? AND json_array_length(docs) > 0
    ORDER BY date DESC, created_at DESC, id LIMIT 7`).all(account_id, from, at);
  const evidence = withDocuments.slice(0, 6).map((entry) => ({ ...entry, docs: JSON.parse(entry.docs) }));
  const filters = new URLSearchParams({ account: account_id, from, to: at });
  return { account_id, currency: account.currency, at, from, statement_cents, recorded_cents, difference_cents, matches: difference_cents === 0,
    evidence, more_evidence: withDocuments.length > evidence.length, movements_path: `/#/movimientos?${filters}` };
}

export const BALANCE_CHECK_TOOL = tool("compare_statement_balance",
  "Compare a statement balance. Cuadrar saldo de extracto.\nReturns the closing difference (statement minus ledger) a link to the period's entries and recent linked documents.\nSinónimos: cuadrar extracto, comprobar saldo bancario, diferencias de saldo",
  statementCheckInput, RO, compareStatement);
