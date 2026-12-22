# Local API and shared assistant

The [README](../README.md) lists Ledger's tools. The stdio MCP bridge forwards ledger calls to the running app. When skills are installed, the bridge also serves its skill tools locally.

## HTTP entry points

| Area | Routes |
| --- | --- |
| App | `GET /api/health` for service status and `GET /api/state` for the interface’s accounts, categories and settings. |
| Agent | `GET /api/agent/tools` for names and input schemas. `POST /api/agent/call` takes `{ "name": "...", "arguments": {} }` and requires Ledger’s bearer token. |
| Accounts and entries | `GET /api/accounts/balances?at=YYYY-MM-DD` for recorded balances, `GET /api/entries` to list or filter movements, and `GET /api/tx/find` for matching expenses. |
| Money of each day | `GET /api/cash?days=30..365&scenario_id=` for the balance day by day, `GET`/`PUT /api/cash/settings` for the cushion, the accounts and the daily spending, and `POST /api/cash/papers/close` to close in Kafka a paper already paid. |
| What is not known | `GET /api/money/asked` for the accounts without a balance and whether the month's income is missing, and `POST /api/money/say` with `account_id` and `balance`, or `income` and `day`. While something is missing, `/api/cash` and the forecast carry `asked` and `told` instead of a shortfall. |
| Undo | `GET /api/undo` for the last changes and `POST /api/undo` with `{ "step": n }` to take one back. A write that sends `X-Ledger-Step` names its step, and writes with the same `X-Ledger-Group` go back together. |
| Tags | `GET /api/tags` for the tags in use with their counts. |
| Proposals | `GET /api/family/proposals` for what waits, `POST /api/family/proposals/:id/decide` with `keep` or `discard`, and `POST /api/family/proposals/:id/undo`. |
| Documents | `POST /api/entries/:id/docs` to attach a reference or edit its label, `DELETE /api/entries/:id/docs?ref=...` to detach, and `GET /api/doc-link?ref=...` to resolve where it opens. |
| Imports | `POST /api/imports/preview` and `POST /api/imports/commit` for CSV and OFX/QFX, with `GET /api/imports` for import history. |
| Reports and forecasts | `GET /api/reports/year`, `GET /api/reports/recurring`, `GET /api/reports/anomalies`, `GET /api/forecast/month`, `GET /api/forecast` and `GET /api/forecast/compare`. |
| Payment mail and subscriptions | `GET /api/mail/source` for the active source, `GET /api/mail/bills` for the bills to pay, `GET /api/mail/settings` and `PUT /api/mail/settings` for its settings, and `GET /api/subscriptions` and `POST /api/subscriptions` to list and add subscriptions. |
| Shared expenses and invoices | `GET /api/splits/balance`, `POST /api/splits/settle`, `GET /api/receivables` and `GET /api/receivables/proposals`. |
| Family agenda | `GET /api/family/agenda` takes `from`, `to` and an optional `sphere`. It requires Ledger’s bearer token. `POST /api/family/agenda/change` takes `{action, id, start?}` with `move`, `done` or `reopen`, for what each item lists in `can`, and answers with the `undo` that puts it back. |

## Mail integration

The mail settings accept `source: "auto"` (default), `"hub"` or `"faustus"`. Automatic mode checks the Hub gateway first.

The direct mail helper uses a Faustus virtual environment when present, or an interpreter given by `FAUSTUS_PYTHON`, `HOARD_FAUSTUS_PYTHON` or `HOARD_HUB_FAUSTUS_PYTHON`. The shared Faustus directory settings `HOARD_FAUSTUS_DIR` and `HOARD_HUB_FAUSTUS_DIR` are also recognised.

The direct helper checks that the Hub and Ledger data belong to the installation. By default it recognises a loopback Hub on port `8810` and the app's `data/` folder. An installation with a different Hub origin or data location can set `HOARD_MAIL_REAL_HUB_URLS` (comma-separated origins) and `HOARD_MAIL_REAL_DATA_DIRS` (absolute directories separated by the platform's path delimiter). The helper requires Ledger to be registered and enabled in the Faustus mail settings.

## Copilot

The shared assistant uses `GET /api/copilot/info`, `GET /api/copilot/panel.js`, `GET /api/copilot/launcher.js` and `POST /api/copilot/proxy`. Identity and credentials are supplied by the server. The data-space ID lives in the Ledger data directory. The info route returns local metadata while the assistant is offline. Its settings link uses `GET /api/copilot/settings` to resolve the current assistant endpoint on demand. Sessions, conversation history and model requests live in Faustus, with the global LLM service configured on Sparks.

The Faustus icon opens the panel. Context contains the current page, month, filters, real objects read from the native API, and complete unsaved form fields. New or missing objects do not invent references. Turn completion refreshes the open view in place. Account, entry, subscription and scenario-line edits send changed fields only and retain typed fields during refreshes. This preserves updates to other fields made through the API or MCP.

The existing native entry API accepts notes up to 2000 characters. Longer unsaved notes are still passed intact as form context; saving follows the existing entry validation contract.
