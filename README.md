# Ledger's Hoard

A local household ledger: accounts, categorised entries, budgets, reports, bank imports, payments read from your mail, shared expenses and the money of each day ahead, stored in a local SQLite database.

Spanish version: [`README.es.md`](README.es.md).

## What it is

Ledger's Hoard is a small web app (Express + React) that keeps your household ledger in a local SQLite database. Ledger amounts are stored as integer cents. You can work with the same records in the interface or through MCP, including from Faustus.

It is one app of the Hoard family and works on its own. Through family services it reads payment mail, sends collection notices, notifies you and appears on the family agenda. The interface is in Spanish and in English: switch at the foot of the window or in **Settings**.

## What it does

**The window**
- Five places: Summary, Movements, Accounts, Ahead and Reports. Every list has its detail beside it: pick a row and edit it there. It works the same on a phone.
- `Ctrl K` finds a movement by merchant or amount and runs anything the app can do, `Space` previews the chosen row, and the right button shows what can be done with it, including taking it to another app of the family. Rows can be dragged.
- **Undo** (`Ctrl Z`) takes back the last change, be it an edit, a deletion, an imported statement or a change to several movements at once. When someone has touched the same thing since, it says so and does not overwrite it. An assistant can undo its own work too.
- **Proposals**: an assistant can propose instead of writing. Each change waits over its field, with the value before and after, and is applied or discarded one by one or all together. What it wants to create waits in the top bar.
- What an assistant writes down can be taken back from **Changes** in the Hub. A movement, a subscription or an invoice it made goes away whole; an expense that joined a movement of the bank only loses its paper.

**The money of each day**
- **Ahead > Forecast** draws the balance day by day, one to twelve months ahead, from what there is today: subscriptions, charges and income that repeat, invoices to collect and the average daily spending, which can be left out.
- It also counts the papers in Kafka that carry an amount: the bill that has arrived replaces the estimate for the same merchant. Once a paper has been paid, it can be closed in Kafka from here.
- It says which day is the lowest, whether it falls under the cushion you choose, how much is missing and **how to get there**: which overdue invoices cover it, or how much to bring from another account. If money will be missing, the family agenda knows. While nobody has said how much there is in the account, or almost nothing comes in, Ledger does not say what is missing: it tells what was spent and what is due this month, and asks for the balance and the month's income right there.
- Scenarios are compared on the same line: an expense or an income once, every month or every quarter.

**Entries and accounts**
- Accounts (cash, bank, card, savings, other) with a currency and opening balance. Archive accounts with entries or forecast assumptions attached. **Balance on a date**, in Accounts, gives each account's recorded balance through the chosen day, inclusive, in its own currency. Enter a statement's closing balance to see the difference and open the movements in that account and period. The comparison also opens supporting documents in the apps that own them. Save a statement closing to reopen it later and compare it with the movements currently recorded. Download the period as CSV or send it to analysis directly from the saved closing. The closing also lists expenses with and without supporting documents and lets you link them there.
- Expense and income categories with optional parent, colour and an editable monthly budget, whose leftover can go on to the next month (**Carry over what is left**); a Spanish default set is seeded on first run.
- **Category rules**: «when the counterparty contains X, use category Y» (also by note and by sign). The family model proposes them from the counterparties without a category and the history proposes the ones it already implies; only the rules you accept are saved. Imports and mail receipts use them on their own, and you can see which stored movements without a category they would fill before applying them. Each rule counts its uses and can be paused or deleted (**Categories**).
- Movements listed by day, with filters (dates, account, category, text, tag, without category), sorting by any column and totals of what is in view. The first line records a new one, and several can be chosen to change their category or delete them.
- Transfers between accounts (two linked entries): they change balances but are excluded from income, expense and budgets.
- **Find a payment by amount** finds expenses of the exact amount up to five days before or after a date. You can filter by currency and use the merchant to rank matches. Select a supporting document from central memory or enter its address. Ledger attaches it to the matching payment or lets you choose a candidate from the results.
- In **Papers**, inside the detail of a movement, search the central memory and link a supporting document in one step, or save a `hoard://app/kind/id` reference on a movement and edit its label. Clicking it opens it in its app if the Hub knows its address. Use **Publish link** to make the movement discoverable from the document through shared references and central memory.

- On an expense's detail, **Purchase reconciliation** shows quantities received, paid and pending lines, and the remaining amount. It accepts partial receipts in the movement's currency and links their supporting documents.
- The manifest announces that `reconcile_purchase` accepts deliveries and inventory items sent by the household app (`homehoard/delivery`, `homehoard/item`), so the family can route them here.

- From the movement detail, **Send to analysis** creates a table for the selected project and sends that revision for analysis. Open the confirmed dataset or retry a pending delivery from the same movement.

**Import**
- Bank CSV: delimiter, header row, date formats, decimal comma and separate debit/credit columns are detected; the mapping can be corrected, the preview shows duplicates, and repeating an import is safe. Open a batch after importing or from the history to see the movements added or matched. Each movement links back to its imported statement. Compare and save a closing directly from the batch with its account and dates already filled. In the account currency, OFX/QFX can prefill the bank's accounting balance even if every movement was already imported.
- OFX/QFX statements.
- A bank row that matches a movement already recorded from mail or typed by hand joins it instead of creating a second entry.
- A payment whose mail is in another currency waits in **Mail** and is recorded when the statement brings it, whichever comes first: the euros are the bank's, the shop and the category come from the mail.

**Reports and planning**
- Summary of the month: spending, income, what is left and how much of the budget is gone, spending by category (with its budget, or its last twelve months and what it usually takes), balances, what was read from the mail and the balance expected at month end with its lines. The forecast includes outstanding invoice balances due from today. Each invoice line opens the bill, and a recurring income estimate for the same payer is skipped in that month. For the current month, it also says how much there would be if the overdue invoices are paid. The forecast loads on its own and offers a retry if it is unavailable.
- Month comparison against the previous month and the three-month average, total and per category.
- Reports: income against spending month by month, spending by category and the whole year by month and category, as a chart or a table, and detection of recurring charges. Recurring and unusual charge reports link to the movements behind each result.
- "Unusual charges": a repeated charge within days, a spike against the merchant's median, an extra charge from a monthly merchant, a large first charge. Signals to review, not proof of fraud.
- **Month by month, by account** compares a scenario with what is recorded or with another scenario, over 3, 6, 12 or 24 months. The API and MCP accept 1 to 24.
- **Savings goals** track contributions and withdrawals against a target in its own currency, with an optional deadline and a suggested monthly contribution. Entries and account balances stay separate from goal contributions.
- Budget and renewal alerts, charged-after-cancelling alerts, and a daily check of overdue invoices.

**Mail**
- In **Mail > How mail is read**, choose automatic (Hub gateway first), Hub only or the Faustus mail helper. The helper uses Faustus's Python and requires a recognised installation and permission for Ledger in Faustus's mail settings. Ledger records detected payments as expenses and refunds as positive entries, with the charge date, merchant, amount, order number when available, and confidence.
- Low-confidence mail and amounts above the review limit go to a review queue. You can accept or ignore an item, and undo a recorded payment. Ledger flags possible duplicates and skips repeat messages and matching orders during import.
- A bill you are asked to pay is not recorded as spent: it waits in **To pay** with its day, counts in the forecast and closes by itself when its payment enters the ledger. A reminder completes it instead of repeating it.
- When an order ends up costing something else, its movement takes the final amount. Mail from somebody who asks for an invoice of yours is not a charge.
- Paste a receipt that is not in the inbox.
- Ledger treats mail text as untrusted data and stores a short excerpt of the message body alongside the subject and extracted payment details.

**Subscriptions**
- Add subscriptions manually or find them in mail or repeated charges. Track monthly and yearly cost by currency, price history, next charge and trial end, and pause or cancel subscriptions. View upcoming charges together.

**Shared expenses**
- Split an expense you paid among people (by share, amount or equally); per-person balances and paybacks, applied to the oldest open share first.

**Invoices you issue**
- Invoices with client, concept, amount, due date, reference and payment instructions.
- By default, Ledger drafts a plain reminder after 1 day overdue and a firmer one after 7, and raises an internal notification after 14 days. The thresholds are configurable. Edit and send drafts through the Hub's mail service. Automatic sending is off by default, and Ledger keeps the editable draft if the service cannot confirm sending.
- Open an invoice and choose **Link income** to reconcile payments already in the ledger. The invoice shows the amount collected, the outstanding balance and a link to each movement. Proposals match the outstanding balance in the same currency. The financial agenda also shows the outstanding amount. The invoice list has instant search by client, reference or description. Open a match and return to the same search and status filter. One income movement can be allocated across several invoices. Enter the portion to apply or use the suggested amount. From the income movement, choose **Apply to invoice** to find and pay outstanding invoices by client, reference or description. The movement keeps the list of linked invoices, the amount applied to each and the balance available for the next allocation. Choose **Unlink** next to a payment to free the allocated amount. If the allocation settled the invoice, the invoice returns to the pending list.

**Income from sales**
- Books the income of a sales batch from the family's sales app, one entry per currency and day, idempotent.

**Financial agenda**
- **Upcoming due dates** in Summary lists outstanding invoices, renewals, expected charges and shared debts through the next two weeks. Each item opens its Ledger view.

## Run it

Requires Node.js 22.13 or later (it uses the built-in `node:sqlite`). No native modules, no Docker.

```sh
git clone https://github.com/Luissalet/LedgersHoard.git
cd LedgersHoard
npm install
npm run build
npm start   # http://127.0.0.1:5180
```

`npm run open` starts the server and opens the browser on Windows. `npm run dev` runs the API and Vite together. With `npm start`, the server binds to `127.0.0.1` and looks up to 100 ports above the preferred one if it is busy. Set `PORT_STRICT=1` to use only the preferred port. For fallback with `npm run open` or `npm run dev`, set `PORT` and leave `LEDGER_PORT` unset.

| Variable | Purpose |
| --- | --- |
| `LEDGER_PORT` / `PORT` | Preferred port (default `5180`). |
| `PORT_STRICT=1` | With `npm start`, fail if the preferred port is unavailable. |
| `LEDGER_DATA_DIR` | Data folder (default `data/` in the app folder, gitignored). |
| `LEDGER_ALLOWED_HOSTS` | Extra host names accepted behind a tunnel, comma-separated, exact or `*.suffix`. |
| `LEDGER_FAUSTUS_DIR` / `FAUSTUS_DIR` | Faustus folder for the local mail helper (also settable in **Settings**). See the [integration notes](docs/API.md) for other mail settings. |
| `LEDGER_MAIL_SCHEDULER=0` | Disable scheduled mail scans and the daily overdue-invoice check. |
| `LEDGER_ALERTS=0` | Turn off the hourly alert check. |
| `LEDGER_URL`, `LEDGER_TOKEN_FILE` / `LEDGER_TOKEN` | Local HTTP address and bearer token for the MCP bridge. The default token file is `mcp-token` in the data folder. If the app starts on a fallback port, set `LEDGER_URL` to its actual address. |
| `VITE_PORT`, `LEDGER_API_PORT` | Preferred Vite port (default `5173`) and API proxy port for standalone Vite. `npm run dev` sets the proxy port. |
| `HOARD_HUB_URL`, `HOARD_EVENTS=0` | Hub address override and switch to disable family event emission. |
| `LEDGER_FAUSTUS_URL` / `HOARD_FAUSTUS_URL`, `HOARD_FAUSTUS_TOKEN` | Copilot address and optional bearer token. Without an address override, the local candidates are ports `7000` and `7001`. The copilot also checks the placement reported by the Hub. |
| `HOARD_COPILOT=0` | Disable the Faustus copilot button and routes. |

For a private tunnel, add its host names to `LEDGER_ALLOWED_HOSTS`. Browsers that support PWA installation can install the app.

## Connect an assistant (MCP)

`server/mcp.js` (also available via `npm run mcp`) is a stdio MCP server. It forwards ledger tool calls to the running app and leaves database access to that process. Keep the app running while the assistant works.

```json
{
  "command": "node",
  "args": ["C:/path/to/ledgers-hoard/server/mcp.js"],
  "env": { "LEDGER_URL": "http://127.0.0.1:5180", "LEDGER_TOKEN_FILE": "C:/path/to/ledgers-hoard/data/mcp-token" }
}
```

`faustus-plugin.json` describes the app for Faustus, including the health check at `GET /api/health`, the launch hint and the MCP command. Ledger registers 108 tools:

| Area | Tools |
| --- | --- |
| Accounts and categories | `list_accounts`, `upsert_account`, `list_categories`, `upsert_category`, `set_budget`, `money_asked`, `money_say` |
| Category rules | `category_rules_list`, `category_rule_save`, `category_rule_delete`, `category_rules_apply`, `category_rules_suggest` |
| Entries | `add_entry`, `list_entries`, `search_entries`, `update_entry`, `delete_entry`, `transfer`, `balance`, `tx_find`, `tx_attach_doc` |
| Reports | `upcoming_finances`, `summary`, `budget_status`, `months_report`, `report_year`, `month_compare`, `category_trend`, `explain_charge`, `recurring_candidates`, `spending_anomalies`, `mail_spending` |
| Money of each day | `cash_line`, `cash_settings` |
| Forecast | `forecast_month`, `list_scenarios`, `get_scenario`, `create_scenario`, `add_scenario_line`, `update_scenario_line`, `delete_scenario_line`, `cash_forecast`, `compare_cash_forecasts` |
| CSV and OFX/QFX import | `import_csv_preview`, `import_csv_commit`, `import_movements`, `movement_imports` |
| Mail | `mail_status`, `mail_scan`, `mail_review`, `mail_bills`, `mail_accept`, `mail_ignore`, `mail_undo`, `mail_paste`, `mail_reset` |
| Subscriptions and alerts | `subscriptions_list`, `subscription_create`, `subscription_update`, `subscriptions_upcoming`, `subscription_delete`, `alert_settings`, `ledger_notifications` |
| Shared expenses | `split_add`, `splits_balance`, `split_settle` |
| Invoices issued | `receivables_list`, `receivable_add`, `receivable_update`, `receivables_check`, `receivable_drafts`, `receivable_send`, `receivable_payment_candidates`, `receivable_record_payment`, `receivable_unlink_payment`, `receivable_mark_paid` |
| Sales | `income_from_sales` |
| Savings goals | `savings_goals`, `savings_goal_create`, `savings_goal_update`, `savings_goal_contribute` |
| Statement comparison and closings | `compare_statement_balance`, `save_statement_closing`, `statement_closings`, `statement_document_review` |
| Supporting documents | `expense_record`, `find_family_documents`, `publish_movement_document`, `link_payment_document` |
| Purchase reconciliation | `reconcile_purchase`, `purchase_reconciliations`, `purchase_line_payments`, `family_delivery_get` |
| Undo | `undo_list`, `undo_change` |
| Proposals | `proposal_open`, `proposal_add`, `proposal_ready`, `proposal_list`, `proposal_get`, `proposal_decide`, `proposal_undo`, `proposal_document` |
| Analysis datasets | `movement_dataset_projects`, `movement_datasets`, `send_movement_dataset`, `statement_datasets`, `send_statement_dataset`, `retry_movement_dataset` |

Account and category names are matched fuzzily and accent-insensitively. Ambiguous names return candidates so the assistant can ask. `mail_undo`, `mail_reset` and `subscription_delete` require `confirm: true`. `delete_entry` takes an ID and its tool instructions tell the assistant to ask before deleting. With `_mode: "propose"`, creating, changing or deleting movements, categories, subscriptions, invoices and scenarios stays as a proposal.

Read the catalogue with `GET /api/agent/tools` and call a tool with `POST /api/agent/call` and Ledger's bearer token. See the [local API](docs/API.md) for native HTTP routes.

## Connection with Faustus and the Hoard family

The read-only `ledger_link_health` tool takes no arguments. Its authenticated HTTP call returns the app ID and status without consulting accounts, transactions or mail or scheduling a budget sweep.

- **Copilot**: every page has a floating Faustus button that opens the assistant in a side panel. The conversation lives in Faustus; this app relays it and tells the assistant which page, month, filters and open form you are looking at. When the assistant finishes a turn the page reloads its data in place without losing what you typed.
- **Materials**: movements, months, accounts, issued invoices, subscriptions, statement closings and scenarios are offered to any app of the family with a preview and their formats (expense, CSV table, deadline and calendar, and the month told in Markdown). `expense_record` takes the expense of any app, for example a filed bill: when the bank already brought it, it is linked to its paper instead of being repeated; otherwise it is recorded on the account and category that merchant usually has.
- **App Dock**: opened beside a Faustus chat, the page registers `ledger_open`, `ledger_filter` and `ledger_view` so the assistant can open records, apply filters and switch sections.
- **Hub** handles the mail gateway, notifications (quiet hours and phone), the address book for shared expenses and the family agenda. `GET /api/family/agenda` uses Ledger's bearer token and includes invoices due and overdue, renewals, trial ends, expected charges and old shared debts. From the family calendar you can move the day of an invoice or of the next charge, mark an invoice collected and mark a bill paid, and take each change back.
- **Skills**: `faustus-plugin.json` names the family skill `household-ledger-month-close`. When skills are installed for Ledger, the MCP bridge also exposes `skills_list` and `skill_read`. Set `HOARD_SKILLS=0` to disable those MCP tools.
- The manifest's `x-knowledge` block tells the family's central memory what this app knows: it writes no kind; the events it emits (`ledger.mail.recorded`); and the tables its catalog may read (`accounts`, `categories`, `entries` without their hidden columns). See the Hub's docs/KNOWLEDGE.md.

All of these are optional: with the hub or Faustus away, every local feature still works and the ones that need another app say so.

**Addresses, related records and family links.** Ledger opens movements, accounts, categories, subscriptions, receivables, scenarios, scenario lines and imports by address. It focuses the item and lets you copy its address. A movement's family address is `hoard://ledger/tx/<id>`; the manifest (`x-family.open`) tells the Hub that it opens at `#/movimientos?tx=<id>`, the view of that single movement. That view shows **Related across the family**: what the other apps know about the shop or payee. The server builds the question from the stored movement and sends only the words of its concept, in the personal sphere: every token with a digit is dropped, so no amount, date, card or account number or reference travels, and neither do the account, the balance, the category, the note, the tags or the linked documents. Transfers between your own accounts, movements whose concept has no word left and addresses that are not a movement are refused without asking. A `hoard://` reference written in a movement's note is shown as a link that opens the record in the app that owns it. Code: `server/related.js`; tests: `tests/related.test.js`.

## Data and security

- The data folder contains `ledgers-hoard.db`, a SQLite database with WAL and versioned migrations, and `mcp-token`, a random bearer token generated when needed and reused across restarts. The default `data/` folder is gitignored.
- The request guard accepts loopback hosts (`localhost`, `127.0.0.1`, `[::1]`) and configured `LEDGER_ALLOWED_HOSTS`. It allows top-level cross-site navigation and App Dock from recognised Faustus origins, and blocks other cross-site requests.
- Ledger stores its records locally. When you use family integrations, Ledger sends the data those features need to the configured Hub or Faustus services.
- Money input such as `12,50`, `1.234,56` or `1,234.56` is parsed by `shared/money.js`, which the interface, API and tools share.

## Project layout

| Path | Contents |
| --- | --- |
| `server/` | Express API, SQLite access, mail engine and parser, scheduler, receivables, reports, forecast, MCP bridge, family client |
| `server/hoard-commons/`, `server/hoard-link.js` | Vendored shared code of the Hoard family (money, dates, guard, MCP bridge); do not edit here |
| `client/` | React 19 + Vite + Tailwind v4 (summary, movements, shared, import, mail, accounts, categories, forecast, subscriptions, invoices, savings, reports, settings) |
| `shared/` | Code used by both server and client (`money.js`) |
| `scripts/` | `launch.mjs`, `dev.mjs` |
| `tests/` | `node:test` suites |

```sh
npm test         # node --test tests/*.test.js
npm run build    # vite build -> dist/
```

Tests use temporary data directories and never touch `data/`.

License: MIT (see `LICENSE`).
