// Category rules: the model writes them once, a plain matcher runs them on every movement. A rule says «a movement whose
// counterparty (or note) contains this text, of this sign, goes to this category». The user keeps, edits or switches each
// rule; imports and receipts that arrive without a category take the first matching rule (the longest pattern wins), and
// «Aplicar» fills the movements already stored without one. Suggestions come from the history (counterparties already
// categorised elsewhere) and, when asked, from the family model, which only ever sees the counterparties without a category
// and the category names; nothing it proposes is saved until the user accepts it.
import { z } from "zod";
import { db, uid, now, transaction } from "./db.js";
import { getCategory, listCategories, resolveCategory } from "./categories.js";
import { fold } from "./hoard-commons/text.js";
import { chat } from "./hoard-link.js";

export const RULE_FIELDS = ["counterparty", "note", "any"];
export const RULE_SIGNS = ["expense", "income", "any"];
export const RULE_SOURCES = ["user", "model", "history"];

const flat = (text) => fold(text, { keepLength: false }).replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();

const ruleShape = {
  pattern: z.string().trim().min(2).max(80),
  field: z.enum(RULE_FIELDS),
  sign: z.enum(RULE_SIGNS),
  category_id: z.string().trim().min(1),
  source: z.enum(RULE_SOURCES),
  note: z.string().trim().max(200),
  enabled: z.boolean(),
};
export const ruleInput = z.object({
  ...ruleShape,
  field: ruleShape.field.default("any"),
  sign: ruleShape.sign.default("any"),
  source: ruleShape.source.default("user"),
  note: ruleShape.note.default(""),
  enabled: ruleShape.enabled.default(true),
});
export const rulePatch = z.object(ruleShape).partial();

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

function row(r) {
  if (!r) return null;
  const category = getCategory(r.category_id);
  return { ...r, enabled: !!r.enabled, category: category ? { id: category.id, name: category.name, kind: category.kind } : null };
}

function categoryOrFail(ref) {
  const byId = getCategory(ref);
  if (byId) return byId;
  const { category, candidates } = resolveCategory(ref);
  if (category) return category;
  fail(candidates.length ? `Categoría "${ref}" ambigua: ${candidates.join(", ")}.` : `Categoría "${ref}" no existe.`);
}

export function listRules() {
  return db().prepare("SELECT * FROM category_rules ORDER BY enabled DESC, length(pattern) DESC, created_at").all().map(row);
}

export function getRule(id) {
  return row(db().prepare("SELECT * FROM category_rules WHERE id = ?").get(id));
}

export function createRule(input) {
  const data = ruleInput.parse(input || {});
  const category = categoryOrFail(data.category_id);
  const key = flat(data.pattern);
  if (key.length < 2) fail("El patrón necesita al menos dos letras o números.");
  const clash = db().prepare("SELECT id FROM category_rules WHERE pattern_key = ? AND field = ? AND sign = ?").get(key, data.field, data.sign);
  if (clash) return { created: false, rule: updateRule(clash.id, { category_id: category.id, enabled: data.enabled, note: data.note }) };
  const id = uid();
  db().prepare(`INSERT INTO category_rules (id, pattern, pattern_key, field, sign, category_id, source, note, enabled, hits, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`).run(id, data.pattern, key, data.field, data.sign, category.id, data.source, data.note, data.enabled ? 1 : 0, now());
  return { created: true, rule: getRule(id) };
}

export function updateRule(id, patch) {
  const current = getRule(id);
  if (!current) return null;
  const data = rulePatch.parse(patch || {});
  const next = { ...current, ...data };
  if (data.category_id) next.category_id = categoryOrFail(data.category_id).id;
  const key = flat(next.pattern);
  if (key.length < 2) fail("El patrón necesita al menos dos letras o números.");
  db().prepare("UPDATE category_rules SET pattern = ?, pattern_key = ?, field = ?, sign = ?, category_id = ?, note = ?, enabled = ? WHERE id = ?")
    .run(next.pattern, key, next.field, next.sign, next.category_id, next.note, next.enabled ? 1 : 0, id);
  return getRule(id);
}

export function deleteRule(id) {
  return db().prepare("DELETE FROM category_rules WHERE id = ?").run(id).changes > 0;
}

/** The first enabled rule that matches a movement ({counterparty, note, amount_cents}); the longest pattern wins. */
export function matchRule({ counterparty = "", note = "", amount_cents = 0 } = {}, rules = null) {
  const pool = rules || db().prepare("SELECT * FROM category_rules WHERE enabled = 1 ORDER BY length(pattern_key) DESC, created_at").all();
  if (!pool.length) return null;
  const who = ` ${flat(counterparty)} `;
  const what = ` ${flat(note)} `;
  const sign = amount_cents > 0 ? "income" : "expense";
  for (const r of pool) {
    if (r.sign !== "any" && r.sign !== sign) continue;
    if (!getCategory(r.category_id)) continue;
    const needle = ` ${r.pattern_key} `;
    const hay = r.field === "counterparty" ? who : r.field === "note" ? what : `${who}${what}`;
    if (hay.includes(needle) || (r.pattern_key.length >= 4 && hay.includes(r.pattern_key))) return r;
  }
  return null;
}

/** Category id for a movement that arrives without one (imports, receipts), counting the rule's hit; null when none matches. */
export function categoryByRule(movement) {
  const r = matchRule(movement);
  if (!r) return null;
  db().prepare("UPDATE category_rules SET hits = hits + 1, last_hit_at = ? WHERE id = ?").run(now(), r.id);
  return r.category_id;
}

/** Fill the stored movements that have no category with the matching rules. dry_run only counts. */
export function applyRules({ dryRun = false, from = null, to = null, limit = 5000 } = {}) {
  const rules = db().prepare("SELECT * FROM category_rules WHERE enabled = 1 ORDER BY length(pattern_key) DESC, created_at").all();
  const rows = db().prepare(`SELECT id, date, amount_cents, counterparty, note FROM entries
    WHERE category_id IS NULL AND transfer_id IS NULL AND (? IS NULL OR date >= ?) AND (? IS NULL OR date <= ?)
    ORDER BY date DESC LIMIT ?`).all(from, from, to, to, limit);
  const hits = [];
  for (const e of rows) {
    const r = matchRule(e, rules);
    if (r) hits.push({ entry: e, rule: r });
  }
  if (!dryRun && hits.length) {
    transaction(() => {
      const set = db().prepare("UPDATE entries SET category_id = ?, updated_at = ? WHERE id = ? AND category_id IS NULL");
      const count = db().prepare("UPDATE category_rules SET hits = hits + 1, last_hit_at = ? WHERE id = ?");
      for (const h of hits) { set.run(h.rule.category_id, now(), h.entry.id); count.run(now(), h.rule.id); }
    });
  }
  const byRule = {};
  for (const h of hits) byRule[h.rule.id] = (byRule[h.rule.id] || 0) + 1;
  return {
    dry_run: !!dryRun, uncategorized: rows.length, matched: hits.length, applied: dryRun ? 0 : hits.length,
    by_rule: listRules().filter((r) => byRule[r.id]).map((r) => ({ id: r.id, pattern: r.pattern, category: r.category?.name, movements: byRule[r.id] })),
    examples: hits.slice(0, 20).map((h) => ({ entry_id: h.entry.id, date: h.entry.date, counterparty: h.entry.counterparty, amount_cents: h.entry.amount_cents,
      category_id: h.rule.category_id, category: getCategory(h.rule.category_id)?.name, rule: h.rule.pattern })),
  };
}

// ---------------------------------------------------------------- suggestions
/** Counterparties of the movements without a category, grouped (most frequent first). */
export function uncategorizedGroups(limit = 40) {
  const rows = db().prepare(`SELECT counterparty, note, amount_cents FROM entries
    WHERE category_id IS NULL AND transfer_id IS NULL ORDER BY date DESC LIMIT 3000`).all();
  const groups = new Map();
  for (const r of rows) {
    const label = String(r.counterparty || r.note || "").trim();
    const key = flat(label).replace(/\b\d+\b/g, "").replace(/\s+/g, " ").trim();
    if (key.length < 2) continue;
    const g = groups.get(key) || { key, sample: label.slice(0, 80), count: 0, expense: 0, income: 0 };
    g.count++;
    if (r.amount_cents > 0) g.income++; else g.expense++;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

/** Rules the history already implies: a counterparty without category whose words were categorised the same way before. */
function historySuggestions(groups) {
  const out = [];
  const known = db().prepare(`SELECT counterparty, category_id, COUNT(*) AS n FROM entries
    WHERE category_id IS NOT NULL AND transfer_id IS NULL AND counterparty <> '' GROUP BY counterparty, category_id ORDER BY n DESC LIMIT 3000`).all();
  for (const g of groups) {
    const votes = new Map();
    for (const k of known) {
      const kk = flat(k.counterparty);
      if (kk.length >= 3 && (g.key.includes(kk) || kk.includes(g.key))) votes.set(k.category_id, (votes.get(k.category_id) || 0) + k.n);
    }
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best && getCategory(best[0])) {
      out.push({ pattern: g.key.split(" ").slice(0, 3).join(" "), field: "any", sign: g.income > g.expense ? "income" : "expense",
        category_id: best[0], category: getCategory(best[0]).name, source: "history", why: `Ya hay ${best[1]} movimientos parecidos en esa categoría.`, covers: g.count });
    }
  }
  return out;
}

const SYSTEM = `You write categorisation rules for a household ledger. Each rule maps a short piece of text found in a movement's counterparty to one of the existing categories.
Return JSON {"rules": [{"pattern": "...", "category": "<exact category name>", "sign": "expense|income|any", "why": "<short reason in Spanish>"}]}.
Patterns: 2-3 distinctive words copied from the counterparties given (lower case, no numbers, no dates, no card digits). One rule per merchant or payer.
Use only category names from the list. Skip a counterparty when no category clearly fits. At most 15 rules.`;

/** Proposed rules (not saved): from the history and, with useModel, from the family model. Each says how many movements it covers. */
export async function suggestRules({ useModel = true, limit = 30 } = {}) {
  const groups = uncategorizedGroups(limit);
  const out = [];
  const seen = new Set();
  const add = (s) => {
    const key = `${flat(s.pattern)}|${s.category_id}`;
    if (seen.has(key) || flat(s.pattern).length < 2) return;
    seen.add(key);
    const probe = { pattern_key: flat(s.pattern), field: s.field || "any", sign: s.sign || "any", category_id: s.category_id, enabled: 1 };
    const covers = groups.filter((g) => matchRule({ counterparty: g.sample, amount_cents: g.income > g.expense ? 1 : -1 }, [probe])).reduce((n, g) => n + g.count, 0);
    if (covers > 0) out.push({ ...s, field: probe.field, sign: probe.sign, covers });
  };
  for (const s of historySuggestions(groups)) add(s);
  let model = { used: false };
  if (useModel && groups.length) {
    const categories = listCategories({ includeArchived: false }).map((c) => ({ name: c.name, kind: c.kind }));
    const answer = await chat({
      messages: [{ role: "system", content: SYSTEM },
                 { role: "user", content: JSON.stringify({ categories, counterparties: groups.map((g) => ({ text: g.sample, movements: g.count, income: g.income > g.expense })) }) }],
      json: true, effort: "low", maxTokens: 1500, temperature: 0, timeoutMs: 120000,
    });
    model = { used: true, ok: !!answer.ok, model: answer.model || null, error: answer.ok ? null : answer.error, proposed: 0, kept: 0 };
    const rules = answer.ok && answer.json ? (Array.isArray(answer.json) ? answer.json : Array.isArray(answer.json.rules) ? answer.json.rules : []) : [];
    model.proposed = rules.length;
    const before = out.length;
    for (const r of rules.slice(0, 20)) {
      if (!r || typeof r.pattern !== "string" || typeof r.category !== "string") continue;
      const { category } = resolveCategory(r.category);
      if (!category) continue;
      const sign = RULE_SIGNS.includes(r.sign) ? r.sign : "any";
      add({ pattern: r.pattern.slice(0, 80), field: "any", sign, category_id: category.id, category: category.name, source: "model",
            why: String(r.why || "").slice(0, 200) });
    }
    model.kept = out.length - before;
  }
  return { uncategorized_groups: groups.length, suggestions: out.sort((a, b) => b.covers - a.covers), model };
}
