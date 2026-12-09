// «Related across the family» on one movement (#/movimientos?tx=<id>): what the other apps of the family know about
// the shop or the payee of this movement. Also installs «family links» (fam-open) for the hoard:// references the
// pages show.
//
// The question is built here, on the server, from the stored movement; whatever the page sends besides the movement's
// URI is ignored. Only the words of the concept (the shop or payee) leave the app, and only its words: every token
// that carries a digit is dropped (amounts, dates, card and account numbers, references), and so are e-mail and web
// addresses. Never the amount, the balance, the account, the category, the note, the tags or the linked documents.
// The scope is imposed: the personal sphere, whatever `scope` the request carries.
// Refused without asking the memory: a URI that names no movement, a transfer between the person's own accounts, and
// a movement whose concept has no word left.
import {
  related, openTarget, relatedScript, declined, RELATED_PATH, OPEN_SUFFIX, SCRIPT_PATH, DEFAULT_LIMIT, MAX_LIMIT,
} from "./hoard-commons/fam-related.js";
import { installOpen } from "./hoard-commons/fam-open.js";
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

/** The whole question about `entry` sent to the family memory, or null when this movement is not asked about. */
export function relatedQuery(entry) {
  if (!entry || entry.transfer_id) return null;
  const title = scrub(entry.counterparty);
  if (!title) return null;
  return { uri: txRef(entry.id), title, text: null, scope: { ...RELATED_SCOPE }, excludeApp: APP };
}

/**
 * GET /api/family/related, /api/family/related/open, /api/family/related.js and the family-links routes
 * (/api/family/open, /api/family/open/describe, /api/family/uri-links.js). Call it before installSpa.
 * `ask` / `open` default to the shared package's related() / openTarget() (tests pass fakes only when they must).
 */
export function installTxRelated(app, { ask = related, open = openTarget, timeoutS = 1.5 } = {}) {
  app.get(RELATED_PATH, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const id = txIdOf(one((req.query || {}).uri));
    const entry = id ? getEntry(id) : null;
    if (!entry) return res.json(declined("not_a_movement"));
    const question = relatedQuery(entry);
    if (!question) return res.json(declined(entry.transfer_id ? "transfer" : "no_concept"));
    const wanted = Number(one(req.query.limit));
    const limit = Number.isFinite(wanted) && wanted > 0 ? Math.min(MAX_LIMIT, Math.trunc(wanted)) : DEFAULT_LIMIT;
    res.json(await ask({ ...question, limit, timeoutS }));
  });
  app.get(RELATED_PATH + OPEN_SUFFIX, async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(await open(one(req.query.uri), one(req.query.locator) || null, { timeoutS }));
  });
  app.get(SCRIPT_PATH, (req, res) => {
    res.set("Cache-Control", "no-cache").type("application/javascript").send(relatedScript());
  });
  const links = installOpen(app);
  return { installed: true, path: RELATED_PATH, script: SCRIPT_PATH, links };
}