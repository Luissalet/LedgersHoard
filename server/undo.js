// Every write can be taken back: triggers note the statement that undoes each row, and a request is one step.
// The notes live in a temporary table of this connection, so they last while the server runs and never reach the file.
import { z } from "zod";
import { db, transaction } from "./db.js";
import { tool, RO } from "./agent-helpers.js";

const KEEP = 60;
// Reads mail or writes to someone: what leaves the app cannot be called back by restoring rows.
const NOT_A_STEP = /^\/api\/(undo|mail\/scan|cash\/papers|family\/|receivables\/notices\/[^/]+\/send|receivables\/sweep|mcp)/;
const READ_ONLY_CALL = /^\/api\/agent\/call/;

let steps = [];
let next = 1;
let connection = null;

const name = (text) => `"${text.replaceAll('"', '""')}"`;
const text = (value) => `'${value.replaceAll("'", "''")}'`;

function install() {
  const raw = db();
  if (connection === raw) return raw;
  raw.exec("CREATE TEMP TABLE IF NOT EXISTS undo_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, row INTEGER NOT NULL, sql TEXT NOT NULL, dead INTEGER NOT NULL DEFAULT 0)");
  const tables = raw.prepare("SELECT name, sql FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
    .filter((t) => !/^\s*CREATE\s+VIRTUAL|WITHOUT\s+ROWID/i.test(t.sql));
  for (const table of tables) {
    const t = name(table.name);
    const columns = raw.prepare(`PRAGMA main.table_info(${t})`).all().map((c) => name(c.name));
    const values = (row) => columns.map((c) => `quote(${row}.${c})`);
    const note = (row, sql) => `BEGIN INSERT INTO undo_log (tbl, row, sql) VALUES (${text(table.name)}, ${row}.rowid, ${sql}); END`;
    raw.exec(`CREATE TEMP TRIGGER ${name(`undo_i_${table.name}`)} AFTER INSERT ON main.${t} ${note("new", `${text(`DELETE FROM ${t} WHERE rowid = `)} || new.rowid`)}`);
    raw.exec(`CREATE TEMP TRIGGER ${name(`undo_u_${table.name}`)} AFTER UPDATE ON main.${t} ${note("old",
      `${text(`UPDATE ${t} SET `)} || ${columns.map((c, i) => `${text(`${i ? ", " : ""}${c} = `)} || ${values("old")[i]}`).join(" || ")} || ' WHERE rowid = ' || old.rowid`)}`);
    raw.exec(`CREATE TEMP TRIGGER ${name(`undo_d_${table.name}`)} AFTER DELETE ON main.${t} ${note("old",
      `${text(`INSERT INTO ${t} (rowid, ${columns.join(", ")}) VALUES (`)} || old.rowid || ', ' || ${values("old").join(" || ', ' || ")} || ')'`)}`);
  }
  connection = raw;
  steps = [];
  return raw;
}

const last = () => db().prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM undo_log").get().n;
const inside = (step) => step.ranges.map(([a, b]) => `(seq > ${a} AND seq <= ${b})`).join(" OR ");

function keep(step) {
  steps.push(step);
  if (steps.length > KEEP) steps = steps.slice(-KEEP);
  db().prepare("DELETE FROM undo_log WHERE seq <= ?").run(steps[0].ranges[0][0]);
  return step;
}

/** What was written after `from` becomes one step; writes of the same group are one step together. */
function record(from, { label = "", group = "", by = "window" } = {}) {
  const to = last();
  if (to <= from) return null;
  const open = steps[steps.length - 1];
  if (group && open?.group === group) { open.ranges.push([from, to]); return open; }
  return keep({ id: next++, label, group, by, at: new Date().toISOString(), ranges: [[from, to]] });
}

const face = ({ id, label, by, at }) => ({ id, label, by, at });
export const undoSteps = () => (connection === db() ? [...steps].reverse().map(face) : []);

/** Take one step back. Refused when a row it touched was written again since: that later value belongs to someone else. */
export function undoStep(id) {
  const raw = install();
  const step = id === undefined ? steps[steps.length - 1] : steps.find((s) => s.id === Number(id));
  if (!step) throw Object.assign(new Error("Ese cambio ya no se puede deshacer."), { status: 404, code: "not_found" });
  const later = raw.prepare(`SELECT 1 FROM undo_log a JOIN undo_log b ON b.tbl = a.tbl AND b.row = a.row AND b.seq > a.seq AND b.dead = 0
    WHERE (${inside(step).replaceAll("seq", "a.seq")}) AND NOT (${inside(step).replaceAll("seq", "b.seq")}) LIMIT 1`).get();
  if (later) throw Object.assign(new Error("Eso ha cambiado después y ya no se puede deshacer."), { status: 409, code: "changed_since" });
  const from = last();
  const back = raw.prepare(`SELECT sql FROM undo_log WHERE ${inside(step)} ORDER BY seq DESC`).all();
  transaction(() => {
    raw.exec("PRAGMA defer_foreign_keys = ON");
    for (const { sql } of back) raw.exec(sql);
  });
  raw.prepare(`UPDATE undo_log SET dead = 1 WHERE seq > ? OR ${inside(step)}`).run(from);
  steps = steps.filter((s) => s !== step);
  const redo = keep({ ...step, id: next++, redo: !step.redo, ranges: [[from, last()]] });
  return { undone: face(step), redo: redo.id };
}

/** One request, one step: its number goes back in a header for the window that asked. */
export function undoable() {
  return (req, res, following) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" || NOT_A_STEP.test(req.path)) return following();
    install();
    const from = last();
    const answer = res.json.bind(res);
    res.json = (body) => {
      const agent = READ_ONLY_CALL.test(req.path);
      const step = record(from, { group: String(req.get("x-ledger-group") || ""), by: agent ? "assistant" : "window", label: agent ? String(req.body?.name || "") : "" });
      if (step) res.set("X-Ledger-Step", String(step.id));
      return answer(body);
    };
    return following();
  };
}

export function installUndoRoutes(app) {
  app.get("/api/undo", (req, res) => res.json({ steps: undoSteps() }));
  app.post("/api/undo", (req, res) => res.json(undoStep(req.body?.step)));
}

export const UNDO_TOOLS = [
  tool("undo_list", "Recent changes that can still be taken back, newest first. Últimos cambios que se pueden deshacer.\nSinónimos: historial, qué has cambiado, deshacer",
    z.object({}), RO, () => ({ steps: undoSteps() })),
  tool("undo_change", "Take back one recent change with all it wrote. Deshacer un cambio reciente.\nIt brings back a deleted movement, an edited budget or removes a whole import. Without `step`, the newest. The result carries `redo`, the step that puts it back.\nSinónimos: deshacer, vuelve atrás, recupera lo borrado",
    z.object({ step: z.number().int().positive().optional().describe("Step number from undo_list") }), {}, ({ step }) => undoStep(step)),
];
