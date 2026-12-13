import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { bootServer, SAMPLE_CSV } from "./helpers.js";

let s;
before(async () => { s = await bootServer(); });
after(async () => { await s.stop(); });

const add = (account_id, date, amount_cents, counterparty, category_id = null) =>
  s.call("POST", "/api/entries", { date, amount_cents, account_id, counterparty, category_id });

test("rules categorise stored movements, new imports, and history suggests them; nothing is saved without asking", async () => {
  const account = (await s.agent("upsert_account", { name: "Banco reglas" })).body.account;
  const cats = (await s.agent("list_categories", {})).body.categories;
  const food = cats.find((c) => c.name === "Comida");
  const pay = cats.find((c) => c.name === "Nómina");
  await add(account.id, "2026-08-02", -1250, "Supermercado Ejemplo Centro", food.id);
  await add(account.id, "2026-08-20", -980, "SUPERMERCADO EJEMPLO 0042");

  const suggested = await s.agent("category_rules_suggest", { use_model: false });
  assert.equal(suggested.status, 200, JSON.stringify(suggested.body));
  const hint = suggested.body.suggestions.find((x) => x.category_id === food.id);
  assert.ok(hint && hint.source === "history" && hint.covers >= 1, JSON.stringify(suggested.body));
  assert.deepEqual((await s.agent("category_rules_list", {})).body.rules, []);
  const withModel = await s.agent("category_rules_suggest", { use_model: true });           // no hub in tests: the history still answers
  assert.equal(withModel.status, 200, JSON.stringify(withModel.body));
  assert.equal(withModel.body.model.used, true);
  assert.ok(withModel.body.suggestions.some((x) => x.source === "history"));

  const made = await s.agent("category_rule_save", { pattern: "supermercado ejemplo", category: "Comida", sign: "expense" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.created, true);
  const same = await s.agent("category_rule_save", { pattern: "Supermercado  Ejemplo", category: "Comida", sign: "expense" });
  assert.equal(same.body.created, false);                                       // same pattern, field and sign: one rule
  await s.agent("category_rule_save", { pattern: "nomina empresa", category: "Nómina", sign: "income" });

  const dry = await s.agent("category_rules_apply", { dry_run: true });
  assert.equal(dry.body.matched, 1);
  assert.equal(dry.body.applied, 0);
  const applied = await s.agent("category_rules_apply", {});
  assert.equal(applied.body.applied, 1);
  const left = (await s.call("GET", "/api/entries?category=none&limit=50")).body.items.filter((e) => e.account_id === account.id);
  assert.equal(left.length, 0);

  // a new import takes the rules on its own: the payroll row becomes Nómina, the supermarket row Comida
  const mapping = (await s.agent("import_csv_preview", { csv: SAMPLE_CSV, account: "Banco reglas" })).body.mapping;
  const commit = await s.agent("import_csv_commit", { csv: SAMPLE_CSV, account: "Banco reglas", mapping });
  assert.equal(commit.status, 200, JSON.stringify(commit.body));
  const imported = (await s.call("GET", "/api/entries?limit=50")).body.items.filter((e) => e.source === "import");
  const byWho = Object.fromEntries(imported.map((e) => [e.counterparty, e.category_id]));
  assert.equal(byWho["NOMINA EMPRESA FICTICIA S.L."], pay.id);
  assert.equal(byWho["COMPRA SUPERMERCADO EJEMPLO"], food.id);
  const rules = (await s.agent("category_rules_list", {})).body.rules;
  assert.ok(rules.every((r) => r.hits >= 1), JSON.stringify(rules));

  const off = await s.agent("category_rule_save", { id: rules[0].id, enabled: false });
  assert.equal(off.body.rule.enabled, false);
  assert.equal((await s.agent("category_rule_delete", { id: rules[0].id })).body.deleted, true);
});
