import { EXACT, SHAPES } from "./english.js";

const KEY = "ledger-lang";

export const english = () => globalThis.document?.documentElement.lang.toLowerCase().startsWith("en") || false;

export function startLanguage() {
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* private window */ }
  if (saved === "en" || saved === "es") document.documentElement.lang = saved;
}

export function saveLanguage(lang) {
  document.documentElement.lang = lang;
  try { localStorage.setItem(KEY, lang); } catch { /* the choice lasts while the page is open */ }
}

/** Two texts, the one of the language in use. */
export const say = (es, en) => (english() ? en : es);

// "Se borrará «{}»": each {} takes what stood there, in the order the English text asks for ({1}, {2}…) or as it comes.
const shapes = SHAPES.map(([es, en]) => ({
  match: new RegExp(`^${es.split("{}").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)")}$`), en,
}));

function known(core) {
  const exact = EXACT[core];
  if (exact !== undefined) return exact;
  for (const { match, en } of shapes) {
    const found = match.exec(core);
    if (!found) continue;
    let at = 0;
    return en.replace(/\{(\d?)\}/g, (_, n) => { at += 1; const piece = found[n ? Number(n) : at] ?? ""; return EXACT[piece] ?? piece; });
  }
  return null;
}

export function translate(text) {
  const [, before, core, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  if (!core || !/\p{L}/u.test(core)) return text;
  const whole = known(core);
  if (whole !== null) return before + whole + after;
  if (!core.includes(", ")) return text;
  // several facts in a row, "3 filas, 2 nuevas": each one by itself, when all of them are known
  const parts = core.split(", ").map((part) => (/\p{L}/u.test(part) ? known(part) : part));
  return parts.includes(null) ? text : before + parts.join(", ") + after;
}
