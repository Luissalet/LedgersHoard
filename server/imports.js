// CSV import: preview (mapping guess + duplicates) and commit (dedupe by hash).
import crypto from "node:crypto";
import { z } from "zod";
import { db, uid, now, transaction } from "./db.js";
import { tabulate, guessMapping, mapRows } from "./csv.js";
import { createEntry, getEntry, hasImportHash } from "./entries.js";
import { getAccount } from "./accounts.js";
import { resolveCategory } from "./categories.js";
import { categoryByRule } from "./category-rules.js";
import { findMatchingEntry, merchantMatches } from "./mail-match.js";
import { looksLikeOfx, ofxTable, OFX_MAPPING } from "./ofx.js";
import { addDays } from "./dates.js";

export const mappingSchema = z.object({
  date: z.string().optional(),
  amount: z.string().optional(),
  debit: z.string().optional(),
  credit: z.string().optional(),
  description: z.string().optional(),
  counterparty: z.string().optional(),
  decimal: z.enum([",", "."]).optional(),
  invert: z.boolean().optional(),
  delimiter: z.string().max(1).optional(),
  hasHeader: z.boolean().optional(),
}).partial();

export const importInput = z.object({
  csv: z.string().min(1).max(5_000_000),
  mapping: mappingSchema.optional(),
  account_id: z.string().optional(),
  filename: z.string().max(200).default(""),
  category_id: z.string().nullable().optional(),
});

/** `nth` tells apart equal rows of one statement (two equal tickets the same day are two payments); the first keeps the plain hash. */
export function importHash(date, amount_cents, description, account_id, nth = 1) {
  return crypto.createHash("sha1").update(`${date}|${amount_cents}|${description}|${account_id}${nth > 1 ? `|${nth}` : ""}`).digest("hex");
}

/**
 * An entry typed by hand in this account for the same amount within 3 days of the bank row, not yet tied to a bank row
 * or a mail: the same payment. With several candidates the one whose concept matches wins; still ambiguous, none.
 */
export function findManualEntry({ amount_cents, date, account_id, merchant = "", note = "", exclude = [] }) {
  if (!account_id) return null;
  const skip = new Set(exclude);
  const rows = db().prepare(
    `SELECT id, date, counterparty, note FROM entries
     WHERE account_id = ? AND amount_cents = ? AND date >= ? AND date <= ? AND transfer_id IS NULL AND import_hash IS NULL AND source = 'manual'
     ORDER BY date`,
  ).all(account_id, amount_cents, addDays(date, -3), addDays(date, 3)).filter((r) => !skip.has(r.id));
  if (rows.length <= 1) return rows[0] || null;
  const named = rows.filter((r) => [merchant, note].some((t) => t && (merchantMatches(t, r.counterparty) || merchantMatches(r.counterparty, t))));
  return named.length === 1 ? named[0] : null;
}

/** Parse the CSV (or OFX/QFX), merge the guessed mapping with the user's and evaluate rows. */
function analyse({ csv, mapping = {}, account_id = "" }) {
  const ofx = looksLikeOfx(csv);
  const table = ofx ? ofxTable(csv) : tabulate(csv, { delimiter: mapping.delimiter, hasHeader: mapping.hasHeader });
  const guessed = ofx ? { ...OFX_MAPPING } : guessMapping(table.columns, table.data);
  const merged = { ...guessed };
  if (ofx) {
    if (mapping.invert !== undefined) merged.invert = mapping.invert; // the columns of an OFX are fixed; only the sign can be flipped
  } else {
    for (const [k, v] of Object.entries(mapping)) if (v !== undefined && v !== "") merged[k] = v;
  }
  if (!ofx && mapping.amount) { delete merged.debit; delete merged.credit; }
  if (!ofx && (mapping.debit || mapping.credit)) delete merged.amount;
  if (!ofx) merged.delimiter = table.delimiter;
  merged.hasHeader = table.hasHeader;
  const rows = mapRows(table.columns, table.data, merged);
  const seenInFile = new Map();
  const adopted = new Set();
  for (const r of rows) {
    if (r.error) continue;
    const key = importHash(r.date, r.amount_cents, r.description, account_id);
    const nth = (seenInFile.get(key) || 0) + 1;
    seenInFile.set(key, nth);
    r.hash = importHash(r.date, r.amount_cents, r.description, account_id, nth);
    r.duplicate = hasImportHash(r.hash);
    if (r.duplicate) continue;
    // A payment already recorded from mail: the bank row is the same payment, not a second one.
    const match = [r.counterparty, r.description].filter(Boolean)
      .map((merchant) => findMatchingEntry({ amount_cents: r.amount_cents, date: r.date, merchant, account_id, mailOnly: true, exclude: [...adopted] }))
      .find(Boolean);
    if (match) { r.mail_entry_id = match.id; adopted.add(match.id); continue; }
    // the same payment typed by hand before the statement arrived
    const manual = findManualEntry({ amount_cents: r.amount_cents, date: r.date, account_id, merchant: r.counterparty, note: r.description, exclude: [...adopted] });
    if (manual) { r.manual_entry_id = manual.id; adopted.add(manual.id); }
  }
  return { table, mapping: merged, rows };
}

export function previewImport(input) {
  const data = importInput.parse(input);
  const { table, mapping, rows } = analyse(data);
  const valid = rows.filter((r) => !r.error);
  const matched = valid.filter((r) => !r.duplicate && r.mail_entry_id);
  const manual = valid.filter((r) => !r.duplicate && r.manual_entry_id);
  return {
    format: table.format || "csv",
    ...(table.format === "ofx" ? { ofx_currency: table.currency, ofx_account: table.account, ofx_statement: table.statement } : {}),
    delimiter: table.delimiter,
    hasHeader: table.hasHeader,
    columns: table.columns,
    mapping,
    rows_total: rows.length,
    rows_valid: valid.length,
    rows_invalid: rows.length - valid.length,
    rows_duplicate: valid.filter((r) => r.duplicate).length,
    rows_matched_mail: matched.length,
    rows_matched_manual: manual.length,
    rows_new: valid.filter((r) => !r.duplicate && !r.mail_entry_id && !r.manual_entry_id).length,
    sample: rows.slice(0, 20).map(({ hash, ...r }) => ({ ...r, duplicate: !!r.duplicate, matched_mail: !!r.mail_entry_id, matched_manual: !!r.manual_entry_id })),
    raw_sample: table.data.slice(0, 5),
  };
}

export function commitImport(input) {
  const data = importInput.parse(input);
  const account = data.account_id && getAccount(data.account_id);
  if (!account) throw Object.assign(new Error("Indica una cuenta existente para importar."), { status: 400 });
  let category_id = data.category_id || null;
  if (category_id && !resolveCategory(category_id).category) category_id = null;
  return transaction(() => {
    const { mapping, rows, table } = analyse(data);
    let added = 0, skipped = 0, invalid = 0;
    const entries = [];
    const matchedEntries = [];
    const manualEntries = [];
    const linked = [];
    for (const [index, r] of rows.entries()) {
      if (r.error) { invalid++; continue; }
      if (r.duplicate) { skipped++; continue; }
      const existing = r.mail_entry_id || r.manual_entry_id;
      if (existing) {
        const entry = adoptBankRow({ ...r, mail_entry_id: existing }, data.account_id, category_id);
        if (r.mail_entry_id) matchedEntries.push(entry);
        else manualEntries.push(entry);
        linked.push([index + 1, entry.id, r.mail_entry_id ? "mail" : "manual"]);
        continue;
      }
      const entry = createEntry({
        date: r.date, amount_cents: r.amount_cents, account_id: data.account_id,
        category_id: category_id || categoryByRule({ counterparty: r.counterparty, note: r.note, amount_cents: r.amount_cents }),
        counterparty: r.counterparty.slice(0, 200), note: r.note.slice(0, 2000), source: "import", import_hash: r.hash,
      });
      entries.push(entry);
      linked.push([index + 1, entry.id, "added"]);
      added++;
    }
    const id = uid();
    db().prepare(
      "INSERT INTO imports (id, created_at, filename, rows_total, rows_added, rows_skipped, mapping) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(id, now(), data.filename, rows.length, added, skipped + invalid, JSON.stringify(mapping));
    const insert = db().prepare("INSERT INTO import_movements (import_id, position, entry_id, outcome) VALUES (?, ?, ?, ?)");
    for (const link of linked) insert.run(id, ...link);
    const dates = rows.filter((row) => !row.error).map((row) => row.date).sort();
    const statement = table.currency === account.currency ? table.statement : null;
    const at = statement?.at || dates.at(-1);
    if (at) {
      const from = statement?.from || dates[0] || `${at.slice(0, 7)}-01`;
      db().prepare(`
        INSERT INTO import_statement_context (import_id, account_id, period_from, closing_date, statement_cents) VALUES (?, ?, ?, ?, ?)`
      ).run(id, account.id, from <= at ? from : at, at, statement?.statement_cents ?? null);
    }
    return {
      id, ...importAddress(id), rows_total: rows.length, rows_added: added, rows_skipped: skipped, rows_invalid: invalid, matched_mail: matchedEntries.length, matched_manual: manualEntries.length, mapping,
      entries: entries.slice(0, 50), matched_entries: matchedEntries.slice(0, 50), matched_manual_entries: manualEntries.slice(0, 50),
    };
  });
}

/**
 * Bank row for a payment that mail already recorded: keep ONE entry. The
 * bank's date, amount and account win; the entry keeps the merchant, the
 * category and the mail reference, and takes the row's hash so importing the
 * same file again skips it.
 */
function adoptBankRow(r, account_id, category_id) {
  const entry = getEntry(r.mail_entry_id);
  const bank = `banco: ${r.description || r.counterparty}`.slice(0, 200);
  const note = `${entry.note} · ${bank}`.slice(0, 2000);
  db().prepare(
    "UPDATE entries SET date = ?, amount_cents = ?, account_id = ?, category_id = COALESCE(category_id, ?), note = ?, source = 'import', import_hash = ?, updated_at = ? WHERE id = ?",
  ).run(r.date, r.amount_cents, account_id, category_id, note, r.hash, now(), entry.id);
  const mailId = String(entry.source_ref || "").replace(/^mail:/, "");
  const mail = db().prepare("SELECT facts FROM mail_messages WHERE message_id = ?").get(mailId);
  if (mail) {
    const facts = { ...JSON.parse(mail.facts || "{}"), matched_bank: true, bank_description: bank };
    db().prepare("UPDATE mail_messages SET facts = ? WHERE message_id = ?").run(JSON.stringify(facts), mailId);
  }
  return getEntry(entry.id);
}

function importAddress(id) {
  const part = encodeURIComponent(id);
  return { path: `#/importar?batch=${part}`, uri: `hoard://ledger/import/${part}` };
}

const presentImport = (row) => ({ ...row, mapping: JSON.parse(row.mapping || "{}"), ...importAddress(row.id) });

export function listImports() {
  return db().prepare("SELECT * FROM imports ORDER BY created_at DESC LIMIT 50").all().map(presentImport);
}

export function movementImports(entryId) {
  return db().prepare(`
    SELECT DISTINCT i.id, i.filename, i.created_at
    FROM import_movements m JOIN imports i ON i.id = m.import_id
    WHERE m.entry_id = ? ORDER BY i.created_at DESC, i.id`
  ).all(entryId).map((batch) => ({ ...batch, ...importAddress(batch.id) }));
}

export function importDetails(id, offset = 0) {
  const batch = db().prepare("SELECT * FROM imports WHERE id = ?").get(id);
  if (!batch) return null;
  const start = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
  const limit = 50;
  const rows = db().prepare(`
    SELECT m.position, m.entry_id, m.outcome, e.date, e.counterparty, e.amount_cents, a.currency
    FROM import_movements m LEFT JOIN entries e ON e.id = m.entry_id LEFT JOIN accounts a ON a.id = e.account_id
    WHERE m.import_id = ? ORDER BY m.position LIMIT ? OFFSET ?`
  ).all(id, limit + 1, start);
  const movements = rows.slice(0, limit).map((row) => ({
    ...row,
    path: row.entry_id ? `#/movimientos?tx=${encodeURIComponent(row.entry_id)}` : null,
    uri: row.entry_id ? `hoard://ledger/tx/${encodeURIComponent(row.entry_id)}` : null,
  }));
  const statement = db().prepare(`
    SELECT s.account_id, a.name AS account_name, a.currency, s.period_from AS "from", s.closing_date AS at, s.statement_cents
    FROM import_statement_context s JOIN accounts a ON a.id = s.account_id WHERE s.import_id = ?`
  ).get(id) || null;
  return { batch: presentImport(batch), statement, movements, next_offset: rows.length > limit ? start + limit : null };
}
