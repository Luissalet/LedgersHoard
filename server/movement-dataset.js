import { createHash } from "node:crypto";
import { z } from "zod";
import { getAccount } from "./accounts.js";
import { fail, RO, tool } from "./agent-helpers.js";
import { db, now } from "./db.js";
import { getEntry } from "./entries.js";
import { digest, refField } from "./family-delivery.js";
import { callApp, txRef } from "./family.js";
import { parse } from "./hoard-commons/fam-open.js";
import { getStatementClosing } from "./statement-closings.js";

const columns = [
  { name: "movement_id", type: "text" }, { name: "date", type: "date" },
  { name: "concept", type: "text" }, { name: "amount_cents", type: "integer", unit: "cent" },
  { name: "currency", type: "text" }, { name: "category", type: "text" },
];
const exportInput = z.object({ tx_id: z.string(), project: refField });
const retryInput = z.object({ request_id: z.string().min(1) });
const historyInput = z.object({ tx_id: z.string() });
const statementInput = z.object({ statement_id: z.string() });
const statementExportInput = statementInput.extend({ project: refField });
const MOVEMENT = { table: "movement_dataset_exports", key: "entry_id", filename: "movement.csv", label: "Ledger movement" };
const STATEMENT = { table: "statement_dataset_exports", key: "statement_id", filename: "statement-period.csv", label: "Ledger statement period" };
const inFlight = new Map();

export async function datasetProjects() {
  const answer = await callApp("atlas", "atlas_projects", { sphere: "personal", state: "active" }, { timeoutMs: 4000 });
  if (!answer.ok || !Array.isArray(answer.result?.projects)) fail("Could not load projects.", { status: 503 });
  return { projects: answer.result.projects.map(({ id, name, created }) => ({
    name, project: { uri: `hoard://atlas/project/${encodeURIComponent(id)}`, revision: String(created) },
  })) };
}

const csvCell = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
const read = (source, requestId) => db().prepare(`SELECT * FROM ${source.table} WHERE request_id = ?`).get(requestId);
const reference = (ref, app, kind) => {
  const address = parse(ref?.uri);
  return address?.app === app && address.kind === kind && Boolean(address.id && ref.revision);
};

function receipt(row) {
  return deliveryResult(row, JSON.parse(row.envelope), JSON.parse(row.receipt));
}

function deliveryResult(row, envelope, result) {
  return { ...result, project: envelope.project, origin: envelope.origin, exported_at: row.created_at, movement_revision: row.revision };
}

function datasetHistory(source, id) {
  return { deliveries: db().prepare(`SELECT * FROM ${source.table} WHERE ${source.key} = ? ORDER BY created_at DESC, rowid DESC`)
    .all(id).map(receipt) };
}

export const movementDatasetHistory = ({ tx_id }) => datasetHistory(MOVEMENT, tx_id);
export const statementDatasetHistory = ({ statement_id }) => datasetHistory(STATEMENT, statement_id);

async function uploadDataset(source, uploadId, projectId, bytes) {
  const chunkSize = 512 * 1024;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const upload = await callApp("atlas", "atlas_file_upload", {
      project_id: projectId, upload_id: uploadId, name: source.filename,
      size: bytes.length, offset, data: bytes.subarray(offset, offset + chunkSize).toString("base64"),
    }, { timeoutMs: 10000 });
    if (!upload.ok) return false;
    if (upload.result?.file?.id) return true;
  }
  return false;
}

async function advance(source, row, recheck) {
  const envelope = JSON.parse(row.envelope);
  const bytes = Buffer.from(row.csv, "utf8");
  const unavailable = (code) => ({ status: "unavailable", request_id: row.request_id, code, retryable: true });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let table = row.table_asset ? JSON.parse(row.table_asset) : null;
  let result;
  if (!table) {
    const uploadId = row.request_id + "-table";
    if (await uploadDataset(source, uploadId, envelope.scope.project, bytes)) {
      const confirmed = await callApp("atlas", "register_work_file", {
        ...envelope, request_id: uploadId,
        payload: { upload_id: uploadId, mime: "text/csv", sha256, size_bytes: bytes.length, label: source.label },
      }, { timeoutMs: 10000 });
      const file = confirmed.result?.result;
      if (confirmed.ok && confirmed.result.status === "done" && confirmed.result.request_id === uploadId
        && reference(file, "atlas", "file") && file.revision === "sha256:" + sha256) {
        table = { file, mime: "text/csv", sha256, size_bytes: bytes.length };
        db().prepare(`UPDATE ${source.table} SET table_asset = ? WHERE request_id = ?`).run(JSON.stringify(table), row.request_id);
      }
    }
  }
  if (!table) result = unavailable("table_unavailable");
  else {
    let candidate = recheck ? (await callApp("nightingale", "family_delivery_get", { request_id: row.request_id }, { timeoutMs: 6000 })).result : null;
    if (!candidate || candidate.request_id !== row.request_id || ["missing", "unavailable"].includes(candidate.status)
      || candidate.status === "failed" && candidate.retryable) {
      candidate = (await callApp("nightingale", "dataset_from_revision", {
        ...envelope, payload: { table, columns, row_key: "movement_id" },
      }, { timeoutMs: 45000 })).result;
    }
    const valid = candidate?.request_id === row.request_id && (["pending", "failed"].includes(candidate.status)
      || candidate.status === "done" && reference(candidate.result, "nightingale", "dataset"));
    result = valid ? candidate : unavailable("dataset_unavailable");
  }
  db().prepare(`UPDATE ${source.table} SET receipt = ? WHERE request_id = ?`).run(JSON.stringify(result), row.request_id);
  return deliveryResult(row, envelope, result);
}

function exportDelivery(source, row, recheck) {
  if (receipt(row).status === "done") return receipt(row);
  if (!inFlight.has(row.request_id)) inFlight.set(row.request_id, advance(source, row, recheck).finally(() => inFlight.delete(row.request_id)));
  return inFlight.get(row.request_id);
}

export function sendMovementDataset(input) {
  const { tx_id, project } = exportInput.parse(input);
  const entry = getEntry(tx_id);
  if (!entry) fail("Movement not found.", { status: 404 });
  const csv = datasetCsv([entry], getAccount(entry.account_id).currency);
  const origin = { uri: txRef(entry.id), revision: entry.updated_at };
  return sendDataset(MOVEMENT, tx_id, origin, project, csv);
}

function datasetCsv(entries, currency) {
  const records = entries.map((entry) => [entry.id, entry.date, entry.counterparty, entry.amount_cents, currency, entry.category_name].map(csvCell).join(","));
  return [columns.map(({ name }) => name).join(","), ...records].join("\r\n") + "\r\n";
}

function statementPeriod(statementId) {
  const closing = getStatementClosing(statementId);
  const entries = db().prepare(`SELECT e.id, e.date, e.counterparty, e.amount_cents, c.name AS category_name
    FROM entries e LEFT JOIN categories c ON c.id = e.category_id
    WHERE e.account_id = ? AND e.date BETWEEN ? AND ?
    ORDER BY e.date, e.created_at, e.id`).all(closing.account_id, closing.period_from, closing.at);
  const csv = datasetCsv(entries, closing.current_currency);
  return { closing, csv };
}

export function sendStatementDataset(input) {
  const { statement_id, project } = statementExportInput.parse(input);
  const { closing, csv } = statementPeriod(statement_id);
  const origin = { uri: closing.uri, revision: "sha256:" + digest([closing.updated_at, csv]) };
  return sendDataset(STATEMENT, statement_id, origin, project, csv);
}

function sendDataset(source, sourceId, origin, project, csv) {
  if (!reference(project, "atlas", "project")) fail("Choose an Atlas project.");
  const id = "ledger-" + digest([origin, project, csv]);
  const existing = read(source, id);
  if (existing) return exportDelivery(source, existing, true);
  const envelope = { v: 1, request_id: id, flow_id: id, origin, project, scope: { sphere: "personal", project: parse(project.uri).id } };
  db().prepare(`INSERT INTO ${source.table} (request_id, ${source.key}, revision, csv, envelope, receipt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, sourceId, origin.revision, csv, JSON.stringify(envelope), JSON.stringify({ status: "pending", request_id: id }), now());
  return exportDelivery(source, read(source, id), false);
}

export function retryMovementDataset({ request_id }) {
  for (const source of [MOVEMENT, STATEMENT]) {
    const row = read(source, request_id);
    if (row) return exportDelivery(source, row, true);
  }
  fail("Dataset delivery not found.", { status: 404 });
}

export function installDatasetRoutes(app) {
  const route = (action) => async (req, res, next) => {
    try { res.json(await action(req)); } catch (error) { next(error); }
  };
  app.get("/api/family/dataset-projects", route(datasetProjects));
  app.get("/api/entries/:id/datasets", route((req) => movementDatasetHistory({ tx_id: req.params.id })));
  app.post("/api/entries/:id/datasets", route((req) => sendMovementDataset({ tx_id: req.params.id, project: req.body?.project })));
  app.get("/api/statement-closings/:id/movements.csv", (req, res) => {
    const { closing, csv } = statementPeriod(req.params.id);
    res.attachment(`statement-through-${closing.at}.csv`).type("text/csv").send(csv);
  });
  app.get("/api/statement-closings/:id/datasets", route((req) => statementDatasetHistory({ statement_id: req.params.id })));
  app.post("/api/statement-closings/:id/datasets", route((req) => sendStatementDataset({ statement_id: req.params.id, project: req.body?.project })));
  app.post("/api/family/dataset-exports/:request_id/retry", route((req) => retryMovementDataset(req.params)));
}

export const DATASET_TOOLS = [
  tool("movement_dataset_projects", "List projects for movement analysis. Listar proyectos para analizar movimientos.\nSinónimos: proyectos de análisis, elegir proyecto, destino de la tabla", z.object({}), RO, datasetProjects),
  tool("movement_datasets", "List movement datasets. Consultar conjuntos de datos de un movimiento.\nShow pending and confirmed deliveries.\nSinónimos: conjuntos de datos enviados, destino del movimiento, envíos pendientes", historyInput, RO, movementDatasetHistory),
  tool("send_movement_dataset", "Send a movement for analysis. Enviar movimiento a análisis.\nExport the current revision through a selected project and return its dataset address.\nSinónimos: exportar movimiento, crear conjunto de datos, enviar a análisis", exportInput,
    { idempotentHint: true, openWorldHint: true }, sendMovementDataset),
  tool("statement_datasets", "List statement period datasets. Consultar conjuntos de datos de un cierre.\nSinónimos: envíos de un cierre, historial de análisis del periodo", statementInput, RO, statementDatasetHistory),
  tool("send_statement_dataset", "Send a statement period for analysis. Enviar el periodo de un cierre a análisis.\nThe table keeps the account and period of the saved closing.\nSinónimos: exportar periodo, analizar extracto, enviar movimientos del cierre", statementExportInput,
    { idempotentHint: true, openWorldHint: true }, sendStatementDataset),
  tool("retry_movement_dataset", "Retry a dataset delivery. Reintentar envío a análisis.\nUse the original source revision and request ID to recover or retry.\nSinónimos: recuperar conjunto de datos, reanudar envío, reintentar exportación", retryInput,
    { idempotentHint: true, openWorldHint: true }, retryMovementDataset),
];
