// Family context for an individual movement. The server alone decides what concept can be shared.
import {
  related, relatedScript, declined, RELATED_PATH, OPEN_SUFFIX, SCRIPT_PATH, DEFAULT_LIMIT, MAX_LIMIT,
} from "./hoard-commons/fam-related.js";
import { installOpen, openTarget, parse } from "./hoard-commons/fam-open.js";
import { getEntry } from "./entries.js";
import { txRef } from "./family.js";

export { RELATED_PATH, OPEN_SUFFIX, SCRIPT_PATH };
export const APP = "ledger";
export const RELATED_SCOPE = Object.freeze({ sphere: "personal" });
export const TITLE_CHARS = 80;
const URI_PREFIX = "hoard://ledger/tx/";

const one = (v) => (Array.isArray(v) ? v[0] : v);

/** The movement id of `hoard://ledger/tx/<id>`; null for anything else. */
export function txIdOf(uri) {
  const text = String(uri ?? "").trim();
  if (!text.startsWith(URI_PREFIX)) return null;
  if (!parse(text)) return null;
  const rest = text.slice(URI_PREFIX.length).split("#")[0];
  if (!rest || rest.includes("/") || /\s/.test(rest)) return null;
  try { return decodeURIComponent(rest) || null; } catch { return null; }
}

/** `value` keeping only its words: no token with a digit, no e-mail or web address, no masked number, no currency sign. */
export function scrub(value) {
  const words = String(value ?? "").split(/\s+/).filter((word) => word
    && !/\d/.test(word) && !/[@*#]/.test(word) && !/^(?:https?:\/\/|www\.)/i.test(word) && !word.includes("/")
    && !/^[€$£]+$/.test(word) && !/^(?:eur|euros?|usd|gbp)$/i.test(word));
  return words.join(" ").replace(/^[\s·|,;:/().-]+|[\s·|,;:/(.-]+$/g, "").slice(0, TITLE_CHARS).trim();
}

const PRIVATE_PAYMENT = /\b(?:bizum|transferencia|transfer|traspaso|p2p|venmo|peer.to.peer|particular|friends and family|amigos y familiares)\b/i;

function queryTitle(entry) {
  if (!entry || entry.transfer_id || PRIVATE_PAYMENT.test(entry.counterparty)
    || entry.tags?.some((tag) => /^(?:private|privad[oa])$/i.test(tag.trim()))) return "";
  return scrub(entry.counterparty);
}

export function relatedQuery(entry) {
  const title = queryTitle(entry);
  return title ? { uri: txRef(entry.id), title, text: null, scope: { ...RELATED_SCOPE }, excludeApp: APP } : null;
}

export const relationshipEligible = (entry) => Boolean(queryTitle(entry));

export function installTxRelated(app, { ask = related, open = openTarget, timeoutS = 4.5 } = {}) {
  app.get(RELATED_PATH, async (req, res, next) => {
    try {
      res.set("Cache-Control", "no-store");
      const id = txIdOf(one(req.query.uri));
      const entry = id ? getEntry(id) : null;
      if (!entry) return res.json(declined("not_a_movement"));
      const question = relatedQuery(entry);
      if (!question) return res.json(declined(entry.transfer_id ? "transfer" : "no_concept"));
      const wanted = Number(one(req.query.limit));
      const limit = Number.isFinite(wanted) && wanted > 0 ? Math.max(1, Math.min(MAX_LIMIT, Math.trunc(wanted))) : DEFAULT_LIMIT;
      const answer = await ask({ ...question, limit, timeoutS });
      if (!answer.ok) return res.json(answer);
      return res.json({
        ...answer,
        items: answer.items.filter((item) => parse(item.uri)),
        // Opening a related item always resolves its own URI at click time.
        apps: answer.apps.map(({ app, name, count }) => ({ app, name, count })),
      });
    } catch (error) { next(error); }
  });
  app.get(RELATED_PATH + OPEN_SUFFIX, async (req, res, next) => {
    try {
      res.set("Cache-Control", "no-store");
      const uri = one(req.query.uri);
      if (!parse(uri)) return res.status(400).json({ ok: false, reason: "bad_uri" });
      return res.json(await open(uri, one(req.query.locator) || null, { timeoutS: 1.5, full: true }));
    } catch (error) { next(error); }
  });
  app.get(SCRIPT_PATH, (req, res) => {
    res.set("Cache-Control", "no-cache").type("application/javascript").send(relatedScript());
  });
  const links = installOpen(app);
  return { installed: true, path: RELATED_PATH, script: SCRIPT_PATH, links };
}