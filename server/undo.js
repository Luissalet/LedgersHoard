// Every write can be taken back: triggers note the statement that undoes each row and who wrote it, and a request is one step.
// The notes live in a temporary table of this connection, so they last while the server runs and never reach the file.
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import { db, transaction } from "./db.js";
import { tool, RO } from "./agent-helpers.js";

const KEEP = 60;
// Reads mail or writes to someone: what leaves the app cannot be called back by restoring rows.
const NOT_A_STEP = /^\/api\/(undo|mail\/scan|cash\/papers|family\/|receivables\/notices\/[^/]+\/send|receivables\/sweep|mcp)/;
const READ_ONLY_CALL = /^\/api\/agent\/call/;
// What a reading keeps for the next one is not a change of anybody's.
const REMEMBERED = ["cash.papers"];

let steps = [];
let next = 1;
let connection = null;
// The request that is writing: one that waits for something else never takes the writes made meanwhile by another window.
const writer = new AsyncLocalStorage();
const running = new Set();
let writers = 0;

const name = (text) => `"${text.replaceAll('"', '""')}"`;
const text = (value) => `'${value.replaceAll("'", "''")}'`;

function install() {
  const raw = db();
  if (connection === raw) return raw;
  raw.exec("CREATE TEMP TABLE IF NOT EXISTS undo_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, writer INTEGER NOT NULL, tbl TEXT NOT NULL, row INTEGER NOT NULL, sql TEXT NOT NULL, dead INTEGER NOT NULL DEFAULT 0)");
  raw.exec("CREATE INDEX IF NOT EXISTS temp.undo_log_writer ON undo_log (writer); CREATE INDEX IF NOT EXISTS temp.undo_log_row ON undo_log (tbl, row)");
  raw.function("undo_writer", () => writer.getStore() ?? 0);
  const tables = raw.prepare("SELECT name, sql FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
    .filter((t) => !/^\s*CREATE\s+VIRTUAL|WITHOUT\s+ROWID/i.test(t.sql));
  for (const table of tables) {
    const t = name(table.name);
    const columns = raw.prepare(`PRAGMA main.table_info(${t})`).all().map((c) => name(c.name));
    const values = (row) => columns.map((c) => `quote(${row}.${c})`);
    const when = (row) => (table.name === "settings" ? ` WHEN ${row}.key NOT IN (${REMEMBERED.map(text).join(", ")}) ` : " ");
    const note = (row, sql) => `${when(row)}BEGIN INSERT INTO undo_log (writer, tbl, row, sql) VALUES (undo_writer(), ${text(table.name)}, ${row}.rowid, ${sql}); END`;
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

const wrote = (id) => !!db().prepare("SELECT 1 FROM undo_log WHERE writer = ? LIMIT 1").get(id);
const inside = (step, column = "writer") => `${column} IN (${step.writers.join(", ")})`;

function keep(step) {
  steps.push(step);
  if (steps.length > KEEP) steps = steps.slice(-KEEP);
  const needed = [...running, ...steps.flatMap((s) => s.writers)];
  db().prepare(`DELETE FROM undo_log WHERE seq < (SELECT MIN(seq) FROM undo_log WHERE writer IN (${needed.join(", ")}))`).run();
  return step;
}

/** What one request wrote becomes a step; the requests of the same group are one step together. */
function record(id, { label = "", group = "", by = "window" } = {}) {
  if (!wrote(id)) return null;
  const open = steps[steps.length - 1];
  if (group && open?.group === group) { open.writers.push(id); return open; }
  return keep({ id: next++, label, group, by, at: new Date().toISOString(), writers: [id] });
}

const face = ({ id, label, by, at }) => ({ id, label, by, at });
export const undoSteps = () => (connection === db() ? [...steps].reverse().map(face) : []);
const changedSince = () => Object.assign(new Error("Eso ha cambiado después y ya no se puede deshacer."), { status: 409, code: "changed_since" });

/** Take one step back. Refused when a row it touched was written again since, or when going back would take with it something
 *  added later (the payments of a goal, the movements of an account): that belongs to someone else. */
export function undoStep(id) {
  const raw = install();
  const step = id === undefined ? steps[steps.length - 1] : steps.find((s) => s.id === Number(id));
  if (!step) throw Object.assign(new Error("Ese cambio ya no se puede deshacer."), { status: 404, code: "not_found" });
  const later = raw.prepare(`SELECT 1 FROM undo_log a JOIN undo_log b ON b.tbl = a.tbl AND b.row = a.row AND b.seq > a.seq AND b.dead = 0
    WHERE ${inside(step, "a.writer")} AND NOT ${inside(step, "b.writer")} LIMIT 1`).get();
  if (later) throw changedSince();
  const mine = ++writers;
  const back = raw.prepare(`SELECT sql FROM undo_log WHERE ${inside(step)} ORDER BY seq DESC`).all();
  try {
    writer.run(mine, () => transaction(() => {
      raw.exec("PRAGMA defer_foreign_keys = ON");
      for (const { sql } of back) raw.exec(sql);
      const others = raw.prepare(`SELECT 1 FROM undo_log a WHERE a.writer = ${mine}
        AND NOT EXISTS (SELECT 1 FROM undo_log b WHERE b.tbl = a.tbl AND b.row = a.row AND ${inside(step, "b.writer")}) LIMIT 1`).get();
      if (others) throw changedSince();
      raw.exec(`UPDATE undo_log SET dead = 1 WHERE writer = ${mine} OR ${inside(step)}`);
    }));
  } catch (error) {
    throw /constraint failed/i.test(error.message) ? changedSince() : error;
  }
  steps = steps.filter((s) => s !== step);
  const redo = keep({ ...step, id: next++, redo: !step.redo, writers: [mine] });
  return { undone: face(step), redo: redo.id };
}

/** One request, one step: its number goes back in a header for the window that asked. */
export function undoable() {
  return (req, res, following) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" || NOT_A_STEP.test(req.path)) return following();
    install();
    const id = ++writers;
    running.add(id);
    res.once("close", () => running.delete(id));
    const answer = res.json.bind(res);
    res.json = (body) => {
      const agent = READ_ONLY_CALL.test(req.path);
      const step = record(id, { group: String(req.get("x-ledger-group") || ""), by: agent ? "assistant" : "window", label: agent ? String(req.body?.name || "") : "" });
      if (step) res.set("X-Ledger-Step", String(step.id));
      return answer(body);
    };
    return writer.run(id, following);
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
