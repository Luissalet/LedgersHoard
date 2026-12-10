// Open by URI, «related across the family» on one movement and «family links»: the manifest against the Hub's own
// resolver, the routes, the minimal question (the words of the concept; never an amount, a balance or an account),
// the imposed scope and the movements that are never asked about. The hub is a recorder that answers nothing;
// every movement, account and number here is invented.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { bootServer } from "./helpers.js";
import { createAccount } from "../server/accounts.js";
import { createEntry, createTransfer } from "../server/entries.js";
import { forget } from "../server/hoard-commons/fam-related.js";
import { installTxRelated, relatedQuery, scrub, txIdOf, RELATED_SCOPE } from "../server/related.js";
import { txRef } from "../server/family.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HUB = process.env.HOARD_HUB_DIR || path.resolve(ROOT, "..", "Hoard Hub");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "faustus-plugin.json"), "utf8"));

const RESOLVER = `
import json, sys
sys.path.insert(0, sys.argv[1])
from hoard_link.hub.open_uri import declared_patterns, resolve
data = json.loads(sys.stdin.read())
family = data["manifest"].get("x-family") or {}
patterns, errors = declared_patterns(family)
apps = [{"id": data["manifest"]["id"], "name": data["manifest"]["name"], "url": "http://app.test", "state": "running",
         "launchable": True, "family": family}]
print(json.dumps({"patterns": len(patterns), "errors": errors, "results": [resolve(c, None, apps) for c in data["cases"]]}))
`;

function hubResolve(t, cases) {
  const python = [".venv/Scripts/python.exe", ".venv/bin/python", "venv/Scripts/python.exe", "venv/bin/python"]
    .map((rel) => path.join(HUB, rel)).find((p) => fs.existsSync(p));
  if (!python || !fs.existsSync(path.join(HUB, "hoard_link", "hub", "open_uri.py"))) {
    t.skip("the Hub repository (with its venv) is not next to this one; set HOARD_HUB_DIR");
    return null;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-open-uri-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "resolve_with_hub.py"), RESOLVER);
  const out = spawnSync(python, [path.join(dir, "resolve_with_hub.py"), HUB], { input: JSON.stringify({ manifest, cases }), encoding: "utf8", cwd: dir, timeout: 120000 });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

test("the declared pattern is valid for the Hub and opens the movement's own view", (t) => {
  const answer = hubResolve(t, ["hoard://ledger/tx/e_7f3a", "hoard://ledger/tx/a%20b", "hoard://ledger/account/a1", "hoard://ledger/subscription/s1"]);
  if (!answer) return;
  assert.deepEqual(answer.errors, []);
  assert.equal(answer.patterns, manifest["x-family"].open.length);
  assert.ok(answer.results[0].ok && answer.results[0].exact);
  assert.equal(answer.results[0].url, "http://app.test/#/movimientos?tx=e_7f3a");
  assert.equal(answer.results[1].url, "http://app.test/#/movimientos?tx=a%20b");
  assert.ok(answer.results[2].exact && answer.results[3].exact);
  assert.equal(answer.results[2].url, "http://app.test/#/cuentas?account=a1");
  assert.equal(answer.results[3].url, "http://app.test/#/suscripciones?subscription=s1");
});

test("the interface knows the route the pattern uses and mounts the element only on one movement", () => {
  const page = fs.readFileSync(path.join(ROOT, "client", "src", "pages", "Movimientos.jsx"), "utf8");
  assert.ok(page.includes('new URLSearchParams(window.location.hash.split("?")[1] || "").get("tx")'));
  const row = fs.readFileSync(path.join(ROOT, "client", "src", "components", "EntryRow.jsx"), "utf8");
  assert.ok(page.includes("{tx && result.items.map"));
  assert.ok(row.indexOf("<FamilyRelated") < row.indexOf("data-entry={entry.id}"));
  const element = fs.readFileSync(path.join(ROOT, "client", "src", "components", "FamilyRelated.jsx"), "utf8");
  assert.ok(element.includes("hoard://ledger/tx/${encodeURIComponent(txId)}"));
  assert.ok(!/item-title|text-from|title=/.test(element), "the page sends nothing but the movement's address");
});

// ---- the question ---------------------------------------------------------------------------------------------------

const SECRETS = ["1.957,90", "42,10", "ES9121000418450200051332", "Nómina Inventada", "4532XXXX9911", "03/09", "Nota reservada",
  "zenobia@correo.invalid", "regalo-secreto", "hoard://kafka/document/7"];
let s, hub, hubSeen, bank, savings, shop, transfer, blank, fake, fakeBase, asked;

before(async () => {
  // a hub that records every byte it is sent and answers nothing useful
  hubSeen = [];
  hub = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => { hubSeen.push(`${req.method} ${decodeURIComponent(req.url)} ${body}`); res.writeHead(404, { "Content-Type": "application/json" }).end("{}"); });
  });
  await new Promise((resolve) => hub.listen(0, "127.0.0.1", resolve));
  process.env.HOARD_HUB_URL = `http://127.0.0.1:${hub.address().port}`;
  process.env.HOARD_EVENTS = "0";
  s = await bootServer();
  bank = createAccount({ name: "Cuenta Nómina Inventada ES9121000418450200051332", opening_balance: 195790 });
  savings = createAccount({ name: "Hucha Inventada" });
  shop = createEntry({ date: "2026-09-03", amount_cents: -4210, account_id: bank.id, source: "manual",
    counterparty: "COMPRA TARJ 4532XXXX9911 Lumen Tienda Inventada 03/09 42,10 EUR zenobia@correo.invalid",
    note: "Nota reservada", tags: ["regalo-secreto"] });
  await s.call("POST", `/api/entries/${shop.id}/docs`, { doc_ref: "hoard://kafka/document/7", label: "Factura" });
  transfer = createTransfer({ from_account_id: bank.id, to_account_id: savings.id, amount_cents: 5000, date: "2026-09-04" });
  blank = createEntry({ date: "2026-09-05", amount_cents: -999, account_id: bank.id, source: "manual", counterparty: "0034 600111222 12/09" });
  // the same routes with a recorder in place of the shared related(): the whole question, as it would be asked
  asked = [];
  const app = express();
  installTxRelated(app, { ask: async (question) => { asked.push(question); return { ok: true, items: [], apps: [], terms: [], took_ms: 0, reason: null }; } });
  fake = await new Promise((resolve) => { const server = app.listen(0, "127.0.0.1", () => resolve(server)); });
  fakeBase = `http://127.0.0.1:${fake.address().port}`;
});
after(async () => {
  await new Promise((resolve) => fake.close(resolve));
  await s.stop();
  await new Promise((resolve) => hub.close(resolve));
  delete process.env.HOARD_HUB_URL;
  delete process.env.HOARD_EVENTS;
});
beforeEach(() => { forget(); asked.length = 0; hubSeen.length = 0; });

const related = (base, uri, extra = {}) => fetch(`${base}/api/family/related?${new URLSearchParams({ uri, ...extra })}`).then(async (r) => ({ status: r.status, cache: r.headers.get("cache-control"), body: await r.json() }));

test("scrub keeps the words of a concept and drops everything with a digit, an address or a mask", () => {
  assert.equal(scrub("COMPRA TARJ 4532XXXX9911 Lumen Tienda Inventada 03/09 42,10 EUR zenobia@correo.invalid"), "COMPRA TARJ Lumen Tienda Inventada");
  assert.equal(scrub("Recibo luz ****1234 ES9121000418450200051332 https://lumen.invalid/f/9 ref#A1"), "Recibo luz");
  assert.equal(scrub("  12,50 €  "), "");
  assert.equal(scrub("Amazon.es Marketplace"), "Amazon.es Marketplace");
  assert.equal(txIdOf("hoard://ledger/tx/a%20b"), "a b");
  for (const bad of ["hoard://ledger/account/a1", "hoard://ledger/tx/", "hoard://ledger/tx/a/b", "hoard://kafka/document/7", "", null]) assert.equal(txIdOf(bad), null, String(bad));
});

test("the question about a movement is its URI, the words of its concept and the personal sphere, nothing else", () => {
  const q = relatedQuery(shop);
  assert.deepEqual(q, { uri: txRef(shop.id), title: "COMPRA TARJ Lumen Tienda Inventada", text: null, scope: { ...RELATED_SCOPE }, excludeApp: "ledger" });
  assert.equal(relatedQuery(blank), null);
  assert.equal(relatedQuery({ id: "x", counterparty: "Hucha", transfer_id: "t1" }), null);
  assert.equal(relatedQuery(null), null);
});

test("the route ignores what the page sends and asks with the stored concept only", async () => {
  const r = await related(fakeBase, txRef(shop.id), { title: "Nota reservada 42,10", text: "Cuenta Nómina Inventada saldo 1.957,90", scope: "work", limit: "4" });
  assert.equal(r.status, 200);
  assert.equal(r.cache, "no-store");
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0], { uri: txRef(shop.id), title: "COMPRA TARJ Lumen Tienda Inventada", text: null, scope: { sphere: "personal" }, excludeApp: "ledger", limit: 4, timeoutS: 4.5 });
  const sent = JSON.stringify(asked[0]);
  for (const secret of SECRETS) assert.ok(!sent.includes(secret), secret);
});

test("a transfer, a concept with no word left and anything that is not a movement are refused without asking", async () => {
  const halves = [transfer.out, transfer.in];
  assert.ok(halves.length >= 1 && halves[0].id, JSON.stringify(transfer));
  const cases = [[txRef(halves[0].id), "transfer"], [txRef(blank.id), "no_concept"], [txRef("nope"), "not_a_movement"],
    ["hoard://ledger/account/" + bank.id, "not_a_movement"], ["hoard://kafka/document/7", "not_a_movement"], ["", "not_a_movement"]];
  for (const [uri, detail] of cases) {
    const r = await related(fakeBase, uri, { title: "Lumen Tienda Inventada" });
    assert.equal(r.status, 200, uri);
    assert.deepEqual(r.body, { ok: false, items: [], apps: [], terms: [], took_ms: 0, reason: "declined", detail }, uri);
  }
  assert.equal(asked.length, 0);
});

test("through the real app nothing sensitive reaches the hub, and a memory that is away is a quiet answer", async () => {
  const r = await related(s.base, txRef(shop.id), { title: "Nota reservada 42,10", text: "Cuenta Nómina Inventada 1.957,90" });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, false);
  assert.deepEqual(r.body.items, []);
  assert.notEqual(r.body.reason, "declined");
  const declinedAnswer = await related(s.base, txRef(blank.id));
  assert.equal(declinedAnswer.body.reason, "declined");
  const wire = hubSeen.join("\n");
  for (const secret of SECRETS) assert.ok(!wire.includes(secret), `${secret} reached the hub`);
  assert.ok(!wire.includes("600111222"));
});

test("the shared scripts and the family-links routes are served by the app", async () => {
  for (const [url, mark] of [["/api/family/related.js", "hoard-related"], ["/api/family/uri-links.js", "hoard-links"]]) {
    const res = await fetch(s.base + url);
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get("content-type"), /javascript/);
    assert.ok((await res.text()).includes(mark), url);
  }
  assert.equal((await s.call("GET", "/api/family/open?uri=nonsense")).status, 400);
  const row = fs.readFileSync(path.join(ROOT, "client", "src", "components", "EntryRow.jsx"), "utf8");
  assert.ok(row.includes("hasFamilyUri(entry.note)") && row.includes("<FamilyLinks as=\"td\" key={entry.note}"));
});
