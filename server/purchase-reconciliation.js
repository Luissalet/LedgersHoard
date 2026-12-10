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

export function installPurchaseRoutes(app) {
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
];
