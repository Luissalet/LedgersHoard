import test from "node:test";
import assert from "node:assert/strict";
import { bootServer } from "./helpers.js";
import { setFamilyApi } from "../server/family.js";

test("payment document matching returns the correct movement and keeps the selected link on replay", async (t) => {
  const links = [];
  setFamilyApi({ refsLink: (...args) => { links.push(args); } });
  t.after(() => setFamilyApi(null));
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example cash", currency: "GBP" });
  const criteria = { date: "2026-03-31", amount: "12,50", currency: "GBP" };
  const makeEntry = (date, merchant) => server.call("POST", "/api/entries", {
    account_id: account.id, date, amount_cents: -1250, counterparty: merchant,
  });
  const { body: first } = await makeEntry(criteria.date, "Example shop");
  await makeEntry("2026-03-30", "Example other shop");
  const path = "/api/family/documents/link-payment";
  const input = { ...criteria, doc_ref: "hoard://kafka/document/example#page:3", label: "Example receipt" };
  const found = await server.call("POST", path, input);
  assert.equal(found.status, 200);
  assert.equal(found.body.state, "linked");
  assert.equal(found.body.movement.uri, `hoard://ledger/tx/${first.id}`);
  assert.equal(found.body.doc.ref, input.doc_ref);
  assert.equal(links[0][1], "hoard://kafka/document/example");

  const { body: second } = await makeEntry(criteria.date, "Example second shop");
  const next = { ...criteria, doc_ref: "hoard://kafka/document/another" };
  const ambiguous = await server.agent("link_payment_document", next);
  assert.equal(ambiguous.body.state, "choose");
  const linked = await server.call("POST", path, { ...next, tx_id: second.id });
  assert.equal(linked.body.movement.uri, `hoard://ledger/tx/${second.id}`);
  const replay = await server.call("POST", path, next);
  assert.deepEqual(replay.body.movement, linked.body.movement);
  assert.equal(replay.body.already, true);
});
