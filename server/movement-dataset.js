import { createHash } from "node:crypto";
import { z } from "zod";
import { getAccount } from "./accounts.js";
import { fail, RO, tool } from "./agent-helpers.js";
import { db, now } from "./db.js";
import { getEntry } from "./entries.js";
import { digest, refField } from "./family-delivery.js";
import { callApp, txRef } from "./family.js";
import { parse } from "./hoard-commons/fam-open.js";

const columns = [
  { name: "movement_id", type: "text" }, { name: "date", type: "date" },
  { name: "concept", type: "text" }, { name: "amount_cents", type: "integer", unit: "cent" },
  { name: "currency", type: "text" }, { name: "category", type: "text" },
];
const exportInput = z.object({ tx_id: z.string(), project: refField });
const retryInput = z.object({ request_id: z.string().min(1) });
const historyInput = z.object({ tx_id: z.string() });
const inFlight = new Map();

export async function datasetProjects() {
  const answer = await callApp("atlas", "atlas_projects", { sphere: "personal", state: "active" }, { timeoutMs: 4000 });
  if (!answer.ok || !Array.isArray(answer.result?.projects)) fail("Could not load projects.", { status: 503 });
  return { projects: answer.result.projects.map(({ id, name, created }) => ({
    name, project: { uri: `hoard://atlas/project/${encodeURIComponent(id)}`, revision: String(created) },
  })) };
}

const csvCell = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
const read = (requestId) => db().prepare("SELECT * FROM movement_dataset_exports WHERE request_id = ?").get(requestId);
const reference = (ref, app, kind) => {
  const address = parse(ref?.uri);
  return address?.app === app && address.kind === kind && Boolean(address.id && ref.revision);
};

function receipt(row) {
  return { ...JSON.parse(row.receipt), project: JSON.parse(row.envelope).project, movement_revision: row.revision };
}

export function movementDatasetHistory({ tx_id }) {
  return { deliveries: db().prepare("SELECT * FROM movement_dataset_exports WHERE entry_id = ? ORDER BY created_at DESC, rowid DESC")
    .all(tx_id).map(receipt) };
}

async function advance(row, recheck) {
  const envelope = JSON.parse(row.envelope);
  const bytes = Buffer.from(row.csv, "utf8");
  const unavailable = (code) => ({ status: "unavailable", request_id: row.request_id, code, retryable: true });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let table = row.table_asset ? JSON.parse(row.table_asset) : null;
  let result;
  if (!table) {
    const uploadId = row.request_id + "-table";
    const upload = await callApp("atlas", "atlas_file_upload", {
      project_id: envelope.scope.project, upload_id: uploadId, name: "movement.csv",
      size: bytes.length, offset: 0, data: bytes.toString("base64"),
    }, { timeoutMs: 10000 });
    if (upload.ok && upload.result?.file?.id) {
      const confirmed = await callApp("atlas", "register_work_file", {
        ...envelope, request_id: uploadId,
        payload: { upload_id: uploadId, mime: "text/csv", sha256, size_bytes: bytes.length, label: "Ledger movement" },
      }, { timeoutMs: 10000 });
      const file = confirmed.result?.result;
      if (confirmed.ok && confirmed.result.status === "done" && confirmed.result.request_id === uploadId
        && reference(file, "atlas", "file") && file.revision === "sha256:" + sha256) {
        table = { file, mime: "text/csv", sha256, size_bytes: bytes.length };
        db().prepare("UPDATE movement_dataset_exports SET table_asset = ? WHERE request_id = ?").run(JSON.stringify(table), row.request_id);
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
  db().prepare("UPDATE movement_dataset_exports SET receipt = ? WHERE request_id = ?").run(JSON.stringify(result), row.request_id);
  return { ...result, project: envelope.project, movement_revision: row.revision };
}

function exportDelivery(row, recheck) {
  if (receipt(row).status === "done") return receipt(row);
  if (!inFlight.has(row.request_id)) inFlight.set(row.request_id, advance(row, recheck).finally(() => inFlight.delete(row.request_id)));
  return inFlight.get(row.request_id);
}

export function sendMovementDataset(input) {
  const { tx_id, project } = exportInput.parse(input);
  const entry = getEntry(tx_id);
  if (!entry) fail("Movement not found.", { status: 404 });
  if (!reference(project, "atlas", "project")) fail("Choose an Atlas project.");
  const csv = columns.map(({ name }) => name).join(",") + "\r\n" +
    [entry.id, entry.date, entry.counterparty, entry.amount_cents, getAccount(entry.account_id).currency, entry.category_name].map(csvCell).join(",") + "\r\n";
  const origin = { uri: txRef(entry.id), revision: entry.updated_at };
  const id = "ledger-" + digest([origin, project, csv]);
  const existing = read(id);
  if (existing) return exportDelivery(existing, true);
  const envelope = { v: 1, request_id: id, flow_id: id, origin, project, scope: { sphere: "personal", project: parse(project.uri).id } };
  db().prepare("INSERT INTO movement_dataset_exports (request_id, entry_id, revision, csv, envelope, receipt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, entry.id, origin.revision, csv, JSON.stringify(envelope), JSON.stringify({ status: "pending", request_id: id }), now());
  return exportDelivery(read(id), false);
}

export function retryMovementDataset({ request_id }) {
  const row = read(request_id);
  if (!row) fail("Dataset delivery not found.", { status: 404 });
  return exportDelivery(row, true);
}

export function installDatasetRoutes(app) {
  const route = (action) => async (req, res, next) => {
    try { res.json(await action(req)); } catch (error) { next(error); }
  };
  app.get("/api/family/dataset-projects", route(datasetProjects));
  app.get("/api/entries/:id/datasets", route((req) => movementDatasetHistory({ tx_id: req.params.id })));
  app.post("/api/entries/:id/datasets", route((req) => sendMovementDataset({ tx_id: req.params.id, project: req.body?.project })));
  app.post("/api/family/dataset-exports/:request_id/retry", route((req) => retryMovementDataset(req.params)));
}

export const DATASET_TOOLS = [
  tool("movement_dataset_projects", "List projects for movement analysis. Listar proyectos para analizar movimientos.\nSinónimos: proyectos de análisis, elegir proyecto, destino de la tabla", z.object({}), RO, datasetProjects),
  tool("movement_datasets", "List movement datasets. Consultar conjuntos de datos de un movimiento.\nShow pending and confirmed deliveries.\nSinónimos: conjuntos de datos enviados, destino del movimiento, envíos pendientes", historyInput, RO, movementDatasetHistory),
  tool("send_movement_dataset", "Send a movement for analysis. Enviar movimiento a análisis.\nExport the current revision through a selected project and return its dataset address.\nSinónimos: exportar movimiento, crear conjunto de datos, enviar a análisis", exportInput,
    { idempotentHint: true, openWorldHint: true }, sendMovementDataset),
  tool("retry_movement_dataset", "Retry a dataset delivery. Reintentar envío a análisis.\nUse the original movement revision and request ID to recover or retry.\nSinónimos: recuperar conjunto de datos, reanudar envío, reintentar exportación", retryInput,
    { idempotentHint: true, openWorldHint: true }, retryMovementDataset),
];
