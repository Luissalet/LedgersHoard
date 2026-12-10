import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setFamilyApi } from "../server/family.js";
import { bootServer } from "./helpers.js";

test("dataset delivery retains the exported revision and recovers a confirmed destination without re-uploading", async (t) => {
  const seen = [];
  let confirmed;
  let bytes;
  setFamilyApi({ call: async (app, tool, args) => {
    seen.push({ app, tool, args });
    if (tool === "atlas_file_upload") {
      bytes = Buffer.from(args.data, "base64");
      return { ok: true, result: { file: { id: "example-file" } } };
    }
    if (tool === "register_work_file") {
      assert.equal(args.payload.sha256, createHash("sha256").update(bytes).digest("hex"));
      return { ok: true, result: { status: "done", request_id: args.request_id, result: {
        uri: "hoard://atlas/file/example-file", revision: "sha256:" + args.payload.sha256,
      } } };
    }
    if (tool === "dataset_from_revision") {
      confirmed = { status: "done", request_id: args.request_id, result: { uri: "hoard://nightingale/dataset/example", revision: "example-data", locator: "row:1" }, outputs: [] };
      return { ok: false, error: "Example lost response" };
    }
    if (tool === "family_delivery_get") return { ok: true, result: confirmed };
    assert.fail(tool);
  } });
  t.after(() => setFamilyApi(null));
  const server = await bootServer();
  t.after(() => server.stop());
  const { body: account } = await server.call("POST", "/api/accounts", { name: "Example account", currency: "GBP" });
  const { body: entry } = await server.call("POST", "/api/entries", { account_id: account.id, amount_cents: -1234, counterparty: "Example, with comma" });
  const path = `/api/entries/${entry.id}/datasets`;
  const project = { uri: "hoard://atlas/project/example", revision: "2" };
  const sent = await server.call("POST", path, { project });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.status, "unavailable");
  assert.equal(seen[2].args.payload.row_key, "movement_id");
  assert.equal(seen[2].args.origin.revision, entry.updated_at);
  assert.match(bytes.toString("utf8"), /"Example, with comma","-1234","GBP"/);
  const recovered = await server.call("POST", `/api/family/dataset-exports/${sent.body.request_id}/retry`, {});
  assert.equal(recovered.body.status, "done");
  assert.deepEqual(recovered.body.result, confirmed.result);
  assert.equal((await server.agent("movement_datasets", { tx_id: entry.id })).status, 200);
  assert.deepEqual((await server.call("GET", path)).body.deliveries, [recovered.body]);
  assert.deepEqual(seen.map((call) => call.tool), ["atlas_file_upload", "register_work_file", "dataset_from_revision", "family_delivery_get"]);
});
