import { z } from "zod";
import { getAccount } from "./accounts.js";
import { fail, RO, tool } from "./agent-helpers.js";
import { db, now, transaction } from "./db.js";
import { getEntry } from "./entries.js";
import { digest, deliveryEnvelope, refField } from "./family-delivery.js";
import { txRef } from "./family.js";
import { txIdOf } from "./related.js";
import { attachDoc } from "./tx-links.js";

const currencyField = z.string().toUpperCase().regex(/^[A-Z]{3}$/);
const line = z.object({
  line_id: z.string().min(1),
  item: refField,
  received: z.number().nonnegative(),
  unit: z.string().min(1),
  paid_minor: z.number().int().nonnegative(),
});
const purchase = z.object({
  lines: z.array(line).min(1),
  document: refField.optional(),
  movement: refField,
  currency: currencyField,
});
const purchaseDelivery = deliveryEnvelope.extend({ payload: purchase });
const localInput = purchase.pick({ lines: true, document: true }).extend({ request_id: z.string().min(1) });
const deliveryInput = z.object({ request_id: z.string().min(1) });
const linePaymentInput = z.object({
  line_ids: z.array(z.string().min(1)).min(1).max(500),
  origins: z.array(z.string().min(1)).optional().describe("Only payments sent from these addresses, for line IDs that repeat between orders"),
});

function movementAmount(entry, currency) {
  const decimals = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
  const amount = Math.abs(entry.amount_cents);
  return decimals < 2 ? amount / 10 ** (2 - decimals) : amount * 10 ** (decimals - 2);
}

function totals(entryId, currency) {
  return db().prepare("SELECT COALESCE(SUM(paid_minor), 0) AS matched FROM purchase_reconciliations WHERE entry_id = ? AND currency = ?")
    .get(entryId, currency).matched;
}

export function familyDeliveryGet({ request_id }) {
  const receipt = db().prepare("SELECT result FROM purchase_reconciliations WHERE request_id = ?").get(request_id);
  return receipt ? JSON.parse(receipt.result) : { status: "missing", request_id };
}

function reconcile(delivery) {
  const { request_id, origin, payload } = delivery;
  const failure = (code) => ({ status: "failed", request_id, code, retryable: false });
  const fingerprint = digest(delivery);
  return transaction(() => {
    const previous = db().prepare("SELECT digest, result FROM purchase_reconciliations WHERE request_id = ?").get(request_id);
    if (previous) return previous.digest === fingerprint ? JSON.parse(previous.result) : failure("request_mismatch");
    const id = txIdOf(payload.movement.uri);
    const entry = id && getEntry(id);
    if (!entry || entry.amount_cents >= 0 || entry.transfer_id) return failure("expense_not_found");
    if (getAccount(entry.account_id).currency !== payload.currency) return failure("currency_mismatch");
    const limit = movementAmount(entry, payload.currency);
    if (!Number.isSafeInteger(limit)) return failure("unrepresentable_amount");
    const keyedLines = new Set(payload.lines.map((item) => item.line_id));
    if (keyedLines.size !== payload.lines.length) return failure("duplicate_line");
    const paid = payload.lines.reduce((total, item) => total + item.paid_minor, 0);
    const matched = totals(id, payload.currency) + paid;
    if (matched > limit) return failure("amount_exceeds_movement");
    if (payload.document) attachDoc(id, payload.document.uri);
    const revision = now();
    db().prepare("UPDATE entries SET updated_at = ? WHERE id = ?").run(revision, id);
    const result = {
      status: "done", request_id, result: { uri: txRef(id), revision }, outputs: [],
      details: { matched_minor: matched, remaining_minor: limit - matched },
    };
    db().prepare(`INSERT INTO purchase_reconciliations
      (request_id, digest, entry_id, currency, paid_minor, origin, document, lines, result, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      request_id, fingerprint, id, payload.currency, paid, JSON.stringify(origin),
      payload.document ? JSON.stringify(payload.document) : null, JSON.stringify(payload.lines), JSON.stringify(result), revision,
    );
    return result;
  });
}

export function reconcilePurchase(input) {
  return reconcile(purchaseDelivery.parse(input));
}

export function purchaseReconciliations(id) {
  const entry = getEntry(id);
  if (!entry) fail("Movement not found.", { status: 404 });
  const currency = getAccount(entry.account_id).currency;
  const matched_minor = totals(id, currency);
  const receipts = db().prepare("SELECT request_id, currency, origin, document, lines, created_at FROM purchase_reconciliations WHERE entry_id = ? ORDER BY created_at DESC, rowid DESC")
    .all(id).map((row) => ({ ...row, origin: JSON.parse(row.origin), document: JSON.parse(row.document), lines: JSON.parse(row.lines) }));
  return { currency, matched_minor, remaining_minor: movementAmount(entry, currency) - matched_minor, receipts };
}

/** What has been paid for each order line, whichever app sent it, so every app shows the same pending quantities. */
export function purchaseLinePayments(input) {
  const { line_ids, origins } = linePaymentInput.parse(input);
  const rows = db().prepare(`SELECT r.request_id, r.entry_id, r.currency, r.created_at, r.origin, line.value AS line
    FROM purchase_reconciliations AS r, json_each(r.lines) AS line
    WHERE json_extract(line.value, '$.line_id') IN (SELECT value FROM json_each(?))
      AND (? IS NULL OR json_extract(r.origin, '$.uri') IN (SELECT value FROM json_each(?)))
    ORDER BY r.created_at, r.rowid`).all(JSON.stringify(line_ids), origins ? 1 : null, JSON.stringify(origins ?? []));
  const lines = new Map(line_ids.map((line_id) => [line_id, { line_id, totals: [], payments: [] }]));
  for (const row of rows) {
    const { line_id, received, unit, paid_minor } = JSON.parse(row.line);
    const line = lines.get(line_id);
    line.payments.push({ request_id: row.request_id, movement: txRef(row.entry_id), origin: JSON.parse(row.origin),
      currency: row.currency, received, unit, paid_minor, created_at: row.created_at });
    let total = line.totals.find((entry) => entry.currency === row.currency && entry.unit === unit);
    if (!total) line.totals.push(total = { currency: row.currency, unit, received: 0, paid_minor: 0 });
    total.received = Math.round((total.received + received) * 1e6) / 1e6;
    total.paid_minor += paid_minor;
  }
  return { lines: [...lines.values()] };
}

export function installPurchaseRoutes(app) {
  app.post("/api/family/purchase-line-payments", (req, res) => res.json(purchaseLinePayments(req.body)));
  app.post("/api/family/reconcile-purchase", (req, res) => res.json(reconcilePurchase(req.body)));
  app.get("/api/family/deliveries/:request_id", (req, res) => res.json(familyDeliveryGet(req.params)));
  app.get("/api/entries/:id/purchase-reconciliations", (req, res) => res.json(purchaseReconciliations(req.params.id)));
  app.post("/api/entries/:id/purchase-reconciliations", (req, res) => {
    const input = localInput.parse(req.body);
    const entry = getEntry(req.params.id);
    if (!entry) fail("Movement not found.", { status: 404 });
    const origin = { uri: txRef(entry.id), revision: entry.created_at };
    res.json(reconcile({ v: 1, request_id: input.request_id, origin,
      payload: { lines: input.lines, document: input.document, movement: origin, currency: getAccount(entry.account_id).currency } }));
  });
}

export const PURCHASE_TOOLS = [
  tool("reconcile_purchase", "Reconcile paid purchase lines. Conciliar las líneas de una compra.\nApply lines to an expense in the same currency. Repeat the request ID to recover the result.\nSinónimos: conciliar compra, casar líneas pagadas, recibir justificante", purchaseDelivery,
    { idempotentHint: true }, reconcilePurchase),
  tool("family_delivery_get", "Recover a family delivery. Consultar entrega de la familia.\nUse the original request ID to recover the confirmed result.\nSinónimos: estado de entrega, recuperar conciliación, consultar resultado", deliveryInput, RO, familyDeliveryGet),
  tool("purchase_reconciliations", "Review reconciled purchase lines. Ver líneas de compra conciliadas.\nReturn deliveries and the remaining amount on the movement.\nSinónimos: conciliaciones de un movimiento, líneas pendientes, importe por conciliar",
    z.object({ tx_id: z.string() }), RO, ({ tx_id }) => purchaseReconciliations(tx_id)),
  tool("purchase_line_payments", "Read what is already paid for some order lines. Ver lo pagado por línea.\nGives received quantity and paid amount per line and currency, whichever app sent the payment, with the movement and the request of each one.\nSinónimos: qué falta por pagar de un pedido, pagos de una línea, saldo de la compra por línea",
    linePaymentInput, RO, purchaseLinePayments),
];
