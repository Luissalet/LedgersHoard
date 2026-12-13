// Agent tools and REST routes for the category rules (category-rules.js).
import { z } from "zod";
import * as rules from "./category-rules.js";
import { tool, RO, fail } from "./agent-helpers.js";

export const CATEGORY_RULE_INSTRUCTIONS = `Category rules: category_rules_suggest proposes rules (from the history and, if asked, the family model) without saving them; show them and save only the ones the user accepts with category_rule_save. category_rules_apply fills the movements without a category (dry_run first to say how many). New imports and mail receipts use the rules on their own.`;

const ruleFields = {
  pattern: z.string().trim().min(2).max(80).describe("Text the counterparty (or note) contains, e.g. «mercadona», «nomina empresa»"),
  category: z.string().trim().min(1).max(80).describe("Category name (fuzzy) or id"),
  field: z.enum(rules.RULE_FIELDS).default("counterparty").describe("Where to look: counterparty, note or any"),
  sign: z.enum(rules.RULE_SIGNS).default("any").describe("Only expenses, only income, or any"),
  note: z.string().trim().max(200).default(""),
};

export const CATEGORY_RULE_TOOLS = [
  tool("category_rules_list",
    "List the category rules with their hits.\nEach rule: pattern, where it looks (counterparty/note/any), sign, category, source (user/model/history), enabled, hits.\nSinónimos: reglas de categoría, categorizar automáticamente, reglas automáticas",
    z.object({}), RO, () => ({ rules: rules.listRules() })),

  tool("category_rule_save",
    "Create or change a category rule (pattern → category).\nWithout id: creates it (the same pattern, field and sign updates the existing rule). With id: changes only the fields given; enabled=false switches it off.\nSinónimos: crear regla, regla de categoría, siempre que ponga, categorizar este comercio",
    z.object({ id: z.string().optional(), ...ruleFields, pattern: ruleFields.pattern.optional(), category: ruleFields.category.optional(),
               source: z.enum(rules.RULE_SOURCES).default("user"), enabled: z.boolean().optional() }), { idempotentHint: true },
    (a) => {
      const patch = {};
      for (const k of ["pattern", "field", "sign", "note", "enabled"]) if (a[k] !== undefined) patch[k] = a[k];
      if (a.category) patch.category_id = a.category;
      if (a.id) {
        const rule = rules.updateRule(a.id, patch);
        if (!rule) fail(`No existe la regla ${a.id}.`, { status: 404 });
        return { created: false, rule };
      }
      if (!a.pattern || !a.category) fail("Para crear una regla hacen falta pattern y category.");
      return rules.createRule({ ...patch, source: a.source });
    }),

  tool("category_rule_delete",
    "Delete a category rule (movements keep their category).\nSinónimos: borrar regla, quitar regla de categoría",
    z.object({ id: z.string().min(1) }), { destructiveHint: true, idempotentHint: true },
    ({ id }) => ({ deleted: rules.deleteRule(id) })),

  tool("category_rules_apply",
    "Fill movements without a category using the rules (dry_run counts only).\nOnly movements with no category are touched; transfers never. Optional from/to (YYYY-MM-DD).\nSinónimos: aplicar reglas, categorizar sin categoría, rellenar categorías",
    z.object({ dry_run: z.boolean().default(false), from: z.string().optional(), to: z.string().optional() }), { idempotentHint: true },
    (a) => rules.applyRules({ dryRun: a.dry_run, from: a.from || null, to: a.to || null })),

  tool("category_rules_suggest",
    "Propose category rules for movements without a category (nothing is saved).\nFrom the history (counterparties already categorised) and, with use_model, from the family model; each with how many movements it would cover.\nSinónimos: proponer reglas, sugerir categorías, la IA escribe reglas, categorizar automáticamente",
    z.object({ use_model: z.boolean().default(true), limit: z.number().int().min(1).max(80).default(30) }), RO,
    (a) => rules.suggestRules({ useModel: a.use_model, limit: a.limit })),
];

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function installCategoryRuleRoutes(app) {
  app.get("/api/category-rules", (req, res) => res.json({ rules: rules.listRules() }));
  app.post("/api/category-rules", (req, res) => {
    const body = req.body || {};
    const out = rules.createRule({ ...body, category_id: body.category_id || body.category });
    res.status(out.created ? 201 : 200).json(out);
  });
  app.patch("/api/category-rules/:id", (req, res) => {
    const rule = rules.updateRule(req.params.id, req.body || {});
    if (!rule) return res.status(404).json({ error: "No existe." });
    res.json({ rule });
  });
  app.delete("/api/category-rules/:id", (req, res) => res.json({ ok: rules.deleteRule(req.params.id) }));
  app.post("/api/category-rules/apply", (req, res) => {
    const b = req.body || {};
    res.json(rules.applyRules({ dryRun: !!b.dry_run, from: b.from || null, to: b.to || null }));
  });
  app.post("/api/category-rules/suggest", wrap(async (req, res) => {
    const b = req.body || {};
    res.json(await rules.suggestRules({ useModel: b.use_model !== false, limit: Math.min(80, Math.max(1, Number(b.limit) || 30)) }));
  }));
}
