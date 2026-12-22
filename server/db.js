// Single SQLite connection (node:sqlite, WAL, busy timeout) with ordered migrations, opened by Hoard Link's openDatabase.
// Only the HTTP server process opens the database; the MCP bridge proxies.
import path from "node:path";
import crypto from "node:crypto";
import { openDatabase } from "./hoard-commons/server.js";
import { merchantKey } from "./hoard-commons/merchants.js";

export const DB_FILE = "ledgers-hoard.db";

const RECEIVABLE_BALANCES_VIEW = `
  CREATE VIEW IF NOT EXISTS receivable_balances AS
    SELECT totals.*, CASE WHEN status = 'paid' THEN 0 ELSE amount_cents - linked_cents END AS remaining_cents
    FROM (
      SELECT r.*, COALESCE((
        SELECT SUM(p.amount_cents) FROM receivable_payments p WHERE p.receivable_id = r.id
      ), 0) AS linked_cents
      FROM receivables r
    ) totals;
`;

const MIGRATIONS = [
  `
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'bank',
    currency TEXT NOT NULL DEFAULT 'EUR',
    opening_balance INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX accounts_name ON accounts(name COLLATE NOCASE);
  CREATE TABLE categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'expense',
    parent_id TEXT NULL REFERENCES categories(id) ON DELETE SET NULL,
    monthly_budget INTEGER NULL,
    color TEXT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX categories_name ON categories(name COLLATE NOCASE);
  CREATE TABLE entries (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    category_id TEXT NULL REFERENCES categories(id) ON DELETE SET NULL,
    counterparty TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    source TEXT NOT NULL DEFAULT 'manual',
    import_hash TEXT NULL UNIQUE,
    transfer_id TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX entries_date ON entries(date);
  CREATE INDEX entries_account ON entries(account_id);
  CREATE INDEX entries_category ON entries(category_id);
  CREATE INDEX entries_transfer ON entries(transfer_id);
  CREATE TABLE imports (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    filename TEXT NOT NULL DEFAULT '',
    rows_total INTEGER NOT NULL DEFAULT 0,
    rows_added INTEGER NOT NULL DEFAULT 0,
    rows_skipped INTEGER NOT NULL DEFAULT 0,
    mapping TEXT NOT NULL DEFAULT '{}'
  );
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE scenarios (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE scenario_lines (
    id TEXT PRIMARY KEY,
    scenario_id TEXT NOT NULL REFERENCES scenarios(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    label TEXT NOT NULL,
    start_month TEXT NOT NULL,
    end_month TEXT NULL,
    cadence TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX scenario_lines_scenario ON scenario_lines(scenario_id);
  `,
  // Payments and subscriptions read from mail. entries.source_ref ties an
  // entry to the message that created it ("mail:<message-id>").
  `
  ALTER TABLE entries ADD COLUMN source_ref TEXT NULL;
  CREATE INDEX entries_source_ref ON entries(source_ref);
  CREATE TABLE mail_messages (
    message_id TEXT PRIMARY KEY,
    ts TEXT NOT NULL,
    sender TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'noise',
    state TEXT NOT NULL DEFAULT 'new',
    facts TEXT NOT NULL DEFAULT '{}',
    entry_id TEXT NULL,
    snippet TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX mail_messages_state ON mail_messages(state);
  CREATE INDEX mail_messages_ts ON mail_messages(ts);
  CREATE INDEX mail_messages_entry ON mail_messages(entry_id);
  CREATE TABLE subscriptions (
    id TEXT PRIMARY KEY,
    merchant TEXT NOT NULL,
    merchant_key TEXT NOT NULL UNIQUE,
    amount_cents INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'EUR',
    period TEXT NOT NULL DEFAULT 'unknown',
    status TEXT NOT NULL DEFAULT 'active',
    last_charge_date TEXT NULL,
    next_charge_date TEXT NULL,
    trial_end_date TEXT NULL,
    account_id TEXT NULL,
    category_id TEXT NULL,
    price_history TEXT NOT NULL DEFAULT '[]',
    source TEXT NOT NULL DEFAULT 'mail',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE mail_runs (
    id TEXT PRIMARY KEY,
    ts TEXT NOT NULL,
    trigger TEXT NOT NULL DEFAULT 'manual',
    ok INTEGER NOT NULL DEFAULT 1,
    error TEXT NOT NULL DEFAULT '',
    since_days INTEGER NOT NULL DEFAULT 0,
    scanned INTEGER NOT NULL DEFAULT 0,
    recorded INTEGER NOT NULL DEFAULT 0,
    review INTEGER NOT NULL DEFAULT 0,
    duplicates INTEGER NOT NULL DEFAULT 0,
    ignored INTEGER NOT NULL DEFAULT 0,
    alerts INTEGER NOT NULL DEFAULT 0,
    ms INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE notifications (
    id TEXT PRIMARY KEY,
    ts TEXT NOT NULL,
    kind TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'low',
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    dedupe_key TEXT NOT NULL UNIQUE,
    payload TEXT NOT NULL DEFAULT '{}',
    delivered TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX notifications_ts ON notifications(ts);
  `,
  // Family links: documents attached to a movement (references to other apps' records), shared expenses with the people
  // who owe a share, their settlements, and the sales lines already booked as income (idempotent by batch + line).
  `
  ALTER TABLE entries ADD COLUMN docs TEXT NOT NULL DEFAULT '[]';
  CREATE TABLE splits (
    id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    person_key TEXT NOT NULL,
    person_ref TEXT NOT NULL DEFAULT '',
    person_name TEXT NOT NULL,
    share_cents INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX splits_entry_person ON splits(entry_id, person_key);
  CREATE INDEX splits_person ON splits(person_key);
  CREATE TABLE settlements (
    id TEXT PRIMARY KEY,
    person_key TEXT NOT NULL,
    person_ref TEXT NOT NULL DEFAULT '',
    person_name TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    entry_id TEXT NULL REFERENCES entries(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX settlements_person ON settlements(person_key);
  CREATE TABLE sales_lines (
    batch TEXT NOT NULL,
    line INTEGER NOT NULL,
    entry_id TEXT NULL REFERENCES entries(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (batch, line)
  );
  `,
  // Hoard Link's merchant keys: a merchant that is not in the family table is keyed by its folded name without the legal suffix
  // ("bar manolo s l" is now "bar manolo"), and the table knows more merchants. What was stored under the old key is re-keyed once.
  rekeyMerchants,
  // Invoices issued and chased (Cobros): the invoice itself, the notices prepared for it (one per step, never twice) and the
  // payments found in the ledger that look like one of them and wait for the user to say yes.
  `
  CREATE TABLE IF NOT EXISTS receivables (
    id TEXT PRIMARY KEY,
    client TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    concept TEXT NOT NULL DEFAULT '',
    amount_cents INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'EUR',
    issued_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    reference TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    payment_link TEXT NOT NULL DEFAULT '',
    payment_terms TEXT NOT NULL DEFAULT '',
    paid_date TEXT NULL,
    paid_entry_id TEXT NULL REFERENCES entries(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS receivables_status ON receivables(status);
  CREATE INDEX IF NOT EXISTS receivables_due ON receivables(due_date);
  CREATE TABLE IF NOT EXISTS receivable_notices (
    id TEXT PRIMARY KEY,
    receivable_id TEXT NOT NULL REFERENCES receivables(id) ON DELETE CASCADE,
    ts TEXT NOT NULL,
    step INTEGER NOT NULL,
    channel TEXT NOT NULL DEFAULT 'email',
    subject TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'draft',
    sent_at TEXT NULL,
    error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS receivable_notices_step ON receivable_notices(receivable_id, step);
  CREATE INDEX IF NOT EXISTS receivable_notices_state ON receivable_notices(state);
  CREATE TABLE IF NOT EXISTS receivable_proposals (
    id TEXT PRIMARY KEY,
    receivable_id TEXT NOT NULL REFERENCES receivables(id) ON DELETE CASCADE,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    reason TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS receivable_proposals_pair ON receivable_proposals(receivable_id, entry_id);
  CREATE INDEX IF NOT EXISTS receivable_proposals_state ON receivable_proposals(state);
  `,
  `
  CREATE TABLE IF NOT EXISTS savings_goals (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    target_cents INTEGER NOT NULL,
    currency TEXT NOT NULL,
    due_date TEXT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS savings_contributions (
    id TEXT PRIMARY KEY,
    goal_id TEXT NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
    amount_cents INTEGER NOT NULL,
    date TEXT NOT NULL,
    note TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS savings_contributions_goal ON savings_contributions(goal_id, date);
  `,
  `
  CREATE TABLE IF NOT EXISTS purchase_reconciliations (
    request_id TEXT PRIMARY KEY,
    digest TEXT NOT NULL,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    currency TEXT NOT NULL,
    paid_minor INTEGER NOT NULL,
    origin TEXT NOT NULL,
    document TEXT NULL,
    lines TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS purchase_reconciliations_entry ON purchase_reconciliations(entry_id, currency);
  `,
  `
  CREATE TABLE IF NOT EXISTS movement_dataset_exports (
    request_id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    revision TEXT NOT NULL,
    csv TEXT NOT NULL,
    envelope TEXT NOT NULL,
    table_asset TEXT NULL,
    receipt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS movement_dataset_exports_entry ON movement_dataset_exports(entry_id);
  `,
  `
  CREATE TABLE IF NOT EXISTS statement_closings (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    period_from TEXT NOT NULL,
    currency TEXT NOT NULL,
    statement_cents INTEGER NOT NULL,
    saved_recorded_cents INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (account_id, at)
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS statement_dataset_exports (
    request_id TEXT PRIMARY KEY,
    statement_id TEXT NOT NULL REFERENCES statement_closings(id) ON DELETE CASCADE,
    revision TEXT NOT NULL,
    csv TEXT NOT NULL,
    envelope TEXT NOT NULL,
    table_asset TEXT NULL,
    receipt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS statement_dataset_exports_closing ON statement_dataset_exports(statement_id);
  `,
  `
  CREATE TABLE IF NOT EXISTS receivable_payments (
    id TEXT PRIMARY KEY,
    receivable_id TEXT NOT NULL REFERENCES receivables(id) ON DELETE CASCADE,
    entry_id TEXT UNIQUE REFERENCES entries(id) ON DELETE SET NULL,
    amount_cents INTEGER NOT NULL,
    date TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS receivable_payments_invoice ON receivable_payments(receivable_id, date);
  ${RECEIVABLE_BALANCES_VIEW}
  `,
  `
  DROP VIEW IF EXISTS receivable_balances;
  DROP VIEW IF EXISTS receivable_income;
  ALTER TABLE receivable_payments RENAME TO single_invoice_payments;
  CREATE TABLE receivable_payments (
    id TEXT PRIMARY KEY,
    receivable_id TEXT NOT NULL REFERENCES receivables(id) ON DELETE CASCADE,
    entry_id TEXT REFERENCES entries(id) ON DELETE SET NULL,
    amount_cents INTEGER NOT NULL,
    date TEXT NOT NULL,
    UNIQUE (receivable_id, entry_id)
  );
  INSERT INTO receivable_payments SELECT id, receivable_id, entry_id, amount_cents, date FROM single_invoice_payments;
  DROP TABLE single_invoice_payments;
  CREATE INDEX receivable_payments_invoice ON receivable_payments(receivable_id, date);
  CREATE INDEX receivable_payments_entry ON receivable_payments(entry_id);
  CREATE INDEX IF NOT EXISTS receivables_paid_entry ON receivables(paid_entry_id);
  ${RECEIVABLE_BALANCES_VIEW}
  CREATE VIEW receivable_income AS
    SELECT income.*, CASE WHEN legacy_payment THEN 0 ELSE MAX(0, amount_cents - allocated_cents) END AS available_cents
    FROM (
      SELECT e.*, a.currency, a.name AS account,
        COALESCE((SELECT SUM(p.amount_cents) FROM receivable_payments p WHERE p.entry_id = e.id), 0) AS allocated_cents,
        EXISTS (
          SELECT 1 FROM receivables r WHERE r.paid_entry_id = e.id
            AND NOT EXISTS (SELECT 1 FROM receivable_payments p WHERE p.entry_id = e.id AND p.receivable_id = r.id)
        ) AS legacy_payment
      FROM entries e JOIN accounts a ON a.id = e.account_id
      WHERE e.amount_cents > 0 AND e.transfer_id IS NULL
    ) income;
  `,
  `
  CREATE TABLE IF NOT EXISTS import_movements (
    import_id TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    entry_id TEXT REFERENCES entries(id) ON DELETE SET NULL,
    outcome TEXT NOT NULL,
    PRIMARY KEY (import_id, position)
  );
  CREATE INDEX IF NOT EXISTS import_movements_entry ON import_movements(entry_id);
  `,
  `
  CREATE TABLE IF NOT EXISTS import_statement_context (
    import_id TEXT PRIMARY KEY REFERENCES imports(id) ON DELETE CASCADE,
    account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    period_from TEXT NOT NULL,
    closing_date TEXT NOT NULL,
    statement_cents INTEGER
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS category_rules (
    id TEXT PRIMARY KEY,
    pattern TEXT NOT NULL,
    pattern_key TEXT NOT NULL,
    field TEXT NOT NULL DEFAULT 'any',
    sign TEXT NOT NULL DEFAULT 'any',
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    source TEXT NOT NULL DEFAULT 'user',
    note TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    hits INTEGER NOT NULL DEFAULT 0,
    last_hit_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS category_rules_key ON category_rules(pattern_key);
  `,
  // the month since which what is left of a budget goes on to the next one; NULL: every month starts anew
  (raw) => { if (!raw.prepare("PRAGMA table_info(categories)").all().some((c) => c.name === "rollover_from")) raw.exec("ALTER TABLE categories ADD COLUMN rollover_from TEXT NULL"); },
];

/** The migration that re-keys the merchants (its number is what the tests replay). */
export const REKEY_MIGRATION = MIGRATIONS.indexOf(rekeyMerchants) + 1;

/** The key the app used before the shared merchant table: the folded name, punctuation as single spaces. */
const legacyKey = (name) => String(name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");

function rekeyMerchants(raw) {
  const taken = new Set(raw.prepare("SELECT merchant_key FROM subscriptions").all().map((r) => r.merchant_key));
  for (const row of raw.prepare("SELECT id, merchant, merchant_key FROM subscriptions").all()) {
    if (row.merchant_key !== legacyKey(row.merchant)) continue;          // a known merchant, or a key built another way (Google Play products)
    const next = merchantKey(row.merchant);
    if (!next || next === row.merchant_key || taken.has(next)) continue;
    raw.prepare("UPDATE subscriptions SET merchant_key = ? WHERE id = ?").run(next, row.id);
    taken.delete(row.merchant_key);
    taken.add(next);
  }
  for (const row of raw.prepare("SELECT message_id, facts FROM mail_messages WHERE json_extract(facts, '$.merchant_key') IS NOT NULL").all()) {
    let facts;
    try { facts = JSON.parse(row.facts); } catch { continue; }
    if (!facts.merchant || facts.merchant_key !== legacyKey(facts.merchant)) continue;
    const next = merchantKey(facts.merchant);
    if (!next || next === facts.merchant_key) continue;
    raw.prepare("UPDATE mail_messages SET facts = ? WHERE message_id = ?").run(JSON.stringify({ ...facts, merchant_key: next }), row.message_id);
  }
}

let database = null;
let dataDirectory = null;

export function init(dataDir) {
  if (database) return database.raw;
  database = openDatabase(path.join(dataDir, DB_FILE), { migrations: MIGRATIONS });
  dataDirectory = dataDir;
  return database.raw;
}

export function db() {
  if (!database) throw new Error("Database not initialised. Call init(dataDir) first.");
  return database.raw;
}

export function dataDir() {
  return dataDirectory;
}

/** Checkpoints the WAL and closes. */
export function close() {
  if (database) database.close();
  database = null;
  dataDirectory = null;
}

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

/** Run fn inside a transaction (BEGIN IMMEDIATE); a nested call is a savepoint. fn must be synchronous. */
export function transaction(fn) {
  if (!database) db();
  return database.tx(fn);
}

export function getSetting(key, fallback = null) {
  const row = db().prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return row ? JSON.parse(row.value) : fallback;
}

export function setSetting(key, value) {
  db().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, JSON.stringify(value));
  return value;
}
