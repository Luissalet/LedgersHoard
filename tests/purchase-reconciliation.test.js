import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";

test("purchase deliveries match partial payments once in the movement's currency and retain the evidence", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example cash", currency: "GBP" });
  const { body: movement } = await server.call("POST", "/api/entries", { account_id: account.id, amount_cents: -5000 });
  const movementRef = { uri: `hoard://ledger/tx/${movement.id}`, revision: movement.updated_at };
  const doc = { uri: "hoard://kafka/document/example", revision: "example-revision", locator: "page:2" };
  const project = { uri: "hoard://atlas/project/example", revision: "1" };
  const item = { uri: "hoard://homehoard/item/example", revision: "2" };
  const args = { v: 1, request_id: "example-receipt", flow_id: "example-flow", origin: doc, scope: { sphere: "personal" }, project,
    payload: { movement: movementRef, document: doc, currency: "GBP", lines: [
      { line_id: "a", item, received: 1, unit: "unit", paid_minor: 1200 },
      { line_id: "b", item, received: 2, unit: "unit", paid_minor: 1800 },
      { line_id: "c", item, received: 0, unit: "unit", paid_minor: 0 },
    ] } };
  const path = "/api/family/reconcile-purchase";
  const first = await server.call("POST", path, args);
  assert.equal(first.status, 200);
  assert.equal(first.body.status, "done");
  assert.equal(first.body.result.uri, movementRef.uri);
  assert.ok(first.body.result.revision);
  assert.deepEqual(first.body.details, { matched_minor: 3000, remaining_minor: 2000 });
  assert.deepEqual((await server.call("POST", path, args)).body, first.body);
  assert.deepEqual((await server.call("GET", "/api/family/deliveries/example-receipt")).body, first.body);
  assert.equal((await server.agent("reconcile_purchase", args)).status, 200);
  assert.equal((await server.call("POST", path, { ...args, payload: { ...args.payload, currency: "EUR" } })).body.code, "request_mismatch");
  assert.equal((await server.call("POST", path, { ...args, request_id: "other-currency", payload: { ...args.payload, currency: "EUR" } })).body.code, "currency_mismatch");
  const history = (await server.call("GET", `/api/entries/${movement.id}/purchase-reconciliations`)).body;
  assert.equal(history.receipts.length, 1);
  assert.deepEqual(history.receipts[0].document, doc);
  assert.equal(history.receipts[0].lines[2].paid_minor, 0);
  assert.equal((await server.call("GET", `/api/entries/${movement.id}`)).body.docs[0].ref, doc.uri);
});

test("the payments of a line add up across apps and can be limited to one order", async (t) => {
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example card" });
  const { body: movement } = await server.call("POST", "/api/entries", { account_id: account.id, amount_cents: -5000 });
  const item = { uri: "hoard://homehoard/item/example", revision: "2" };
  const pay = (request_id, origin, received, paid_minor) => server.agent("reconcile_purchase", { v: 1, request_id, flow_id: "f", origin: { uri: origin, revision: "1" },
    scope: { sphere: "personal" }, project: { uri: "hoard://atlas/project/example", revision: "1" },
    payload: { movement: { uri: `hoard://ledger/tx/${movement.id}`, revision: "1" }, currency: "EUR", lines: [{ line_id: "a", item, received, unit: "unit", paid_minor }] } });
  await pay("one", "hoard://hermes/shipment/first", 1, 1000);
  await pay("two", "hoard://cookhoard/menu-purchase/first", 2, 1500);
  await pay("two", "hoard://cookhoard/menu-purchase/first", 2, 1500);
  const read = async (args) => (await server.agent("purchase_line_payments", args)).body.lines;
  const [line, unknown] = await read({ line_ids: ["a", "b"] });
  assert.deepEqual(line.totals, [{ currency: "EUR", unit: "unit", received: 3, paid_minor: 2500 }]);
  assert.deepEqual(unknown, { line_id: "b", totals: [], payments: [] });
  const [one] = await read({ line_ids: ["a"], origins: ["hoard://hermes/shipment/first"] });
  assert.deepEqual(one.payments.map((entry) => entry.request_id), ["one"]);
});
