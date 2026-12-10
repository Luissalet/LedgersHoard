import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setFamilyApi } from "../server/family.js";
import { bootServer } from "./helpers.js";

test("a closing exports exactly its account and dates and retains the analysis address by revision", async (t) => {
  const transfers = [];
  let csv;
  setFamilyApi({ call: async (_app, name, args) => {
    if (name === "atlas_file_upload") {
      csv = Buffer.from(args.data, "base64");
      return { ok: true, result: { file: { id: "statement-table" } } };
    }
    if (name === "register_work_file") {
      assert.equal(args.payload.sha256, createHash("sha256").update(csv).digest("hex"));
      return { ok: true, result: { status: "done", request_id: args.request_id, result: {
        uri: "hoard://atlas/file/statement-table", revision: "sha256:" + args.payload.sha256,
      } } };
    }
    assert.equal(name, "dataset_from_revision");
    transfers.push(args);
    return { ok: true, result: { status: "done", request_id: args.request_id,
      result: { uri: "hoard://nightingale/dataset/example", revision: "1", locator: "row:1" }, outputs: [] } };
  } });
  t.after(() => setFamilyApi(null));
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example cash", currency: "GBP" });
  const { body: other } = await server.call("POST", "/api/accounts", { name: "Other example" });
  const record = (accountId, date, concept) => server.call("POST", "/api/entries", {
    account_id: accountId, date, counterparty: concept, amount_cents: -500,
  });
  const { body: first } = await record(account.id, "2026-03-01", "First, example");
  const { body: last } = await record(account.id, "2026-03-31", 'Last "example"');
  await record(account.id, "2026-04-01", "After the period");
  await record(other.id, "2026-03-31", "Other account");
  const { body: closing } = await server.call("POST", "/api/statement-closings", {
    account_id: account.id, at: "2026-03-31", statement_balance: "-10",
  });
  const path = `/api/statement-closings/${closing.id}/datasets`;
  const project = { uri: "hoard://atlas/project/example", revision: "1" };
  const response = await fetch(server.base + closing.csv_path);
  assert.equal(response.status, 200);
  const local = await response.text();
  const firstSend = await server.call("POST", path, { project });
  assert.equal(firstSend.status, 200);
  assert.equal(firstSend.body.status, "done");
  assert.equal(csv.toString("utf8"), local);
  assert.match(local, /"First, example"/);
  assert.match(local, /"Last ""example"""/);
  assert.deepEqual(local.trim().split("\r\n").slice(1).map((line) => line.split(",")[0]), [`"${first.id}"`, `"${last.id}"`]);
  assert.equal(transfers[0].origin.uri, closing.uri);
  assert.equal(transfers[0].payload.row_key, "movement_id");
  assert.deepEqual((await server.agent("send_statement_dataset", { statement_id: closing.id, project })).body, firstSend.body);
  assert.equal(transfers.length, 1);
  await record(account.id, "2026-03-31", "Adjustment");
  await server.call("POST", path, { project });
  assert.notEqual(transfers[1].origin.revision, transfers[0].origin.revision);
  assert.equal((await server.call("GET", path)).body.deliveries.length, 2);
});
