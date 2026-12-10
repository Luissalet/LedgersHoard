import { z } from "zod";
import { getAccount, accountBalance } from "./accounts.js";
import { amountField, fail, RO, tool } from "./agent-helpers.js";
import { parseDate } from "./dates.js";
import { parseAmount } from "./money.js";

const checkInput = z.object({
  account_id: z.string(),
  at: z.string().describe("Closing date, inclusive"),
  from: z.string().optional().describe("First day to review, defaults to the first of the closing month"),
  statement_balance: amountField,
});

export function compareStatement(input) {
  const { account_id, at: closingDate, from: openingDate, statement_balance } = checkInput.parse(input);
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
  const filters = new URLSearchParams({ account: account_id, from, to: at });
  return { account_id, currency: account.currency, at, from, statement_cents, recorded_cents, difference_cents, matches: difference_cents === 0,
    movements_path: `/#/movimientos?${filters}` };
}

export const BALANCE_CHECK_TOOL = tool("compare_statement_balance",
  "Compare a statement balance. Cuadrar saldo de extracto.\nReturns the closing difference (statement minus ledger) and a link to the period's entries.\nSinónimos: cuadrar extracto, comprobar saldo bancario, diferencias de saldo",
  checkInput, RO, compareStatement);
