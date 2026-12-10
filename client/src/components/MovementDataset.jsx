import React, { useEffect, useState } from "react";
import { FamilyAnchor } from "./FamilyLinks.jsx";
import { Field } from "./ui.jsx";
import { isEnglish, productRequest } from "../product-api.js";
import { useCopilotRefresh } from "../copilot-hooks.js";

export default function MovementDataset({ entryId, statementId }) {
  const en = isEnglish();
  const path = statementId ? `/api/statement-closings/${encodeURIComponent(statementId)}/datasets`
    : `/api/entries/${encodeURIComponent(entryId)}/datasets`;
  const sendLabel = statementId ? (en ? "Send period to analysis" : "Enviar periodo a análisis") : (en ? "Send to analysis" : "Enviar a análisis");
  const submitLabel = statementId ? (en ? "Send period" : "Enviar periodo") : (en ? "Send movement" : "Enviar movimiento");
  const [results, setResults] = useState(null);
  const [projects, setProjects] = useState(null);
  const [show, setShow] = useState(false);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const refresh = async () => {
    try { setResults((await productRequest(path)).deliveries); }
    catch { setError("history"); }
  };
  useEffect(() => { void refresh(); }, [path]);
  useCopilotRefresh(refresh);

  const getProjects = async () => {
    setShow(true);
    setError(null);
    if (projects) return;
    try {
      const current = (await productRequest("/api/family/dataset-projects")).projects;
      setProjects(current);
      if (current.length === 1) setSelected(current[0].project.uri);
    } catch { setError("projects"); }
  };
  const submit = async (url, body) => {
    setBusy(true);
    setError(null);
    try {
      await productRequest(url, "POST", body);
      setShow(false);
      await refresh();
    }
    catch { setError("send"); }
    finally { setBusy(false); }
  };

  const current = projects?.find(({ project }) => project.uri === selected);
  return <section className="space-y-2 border-t pt-4" style={{ borderColor: "var(--line)" }}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{en ? "Analysis datasets" : "Conjuntos de datos para análisis"}</h3>
      {!show && <button className="btn btn-sm" type="button" disabled={busy} onClick={getProjects}>{sendLabel}</button>}
    </div>
    {!results && !error && <p className="help" role="status">{en ? "Loading deliveries…" : "Cargando envíos…"}</p>}
    {results?.map((row) => <div key={row.request_id} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
      {row.status === "done" ? <FamilyAnchor uri={row.result.locator ? `${row.result.uri}#${row.result.locator}` : row.result.uri} className="btn-link">
        {en ? "Open dataset" : "Abrir conjunto de datos"}</FamilyAnchor> : <>
        <span className="help">{row.code === "table_unavailable" ? (en ? "Could not prepare the project table." : "No se pudo preparar la tabla del proyecto.")
          : row.status === "pending" ? (en ? "Creation pending." : "Pendiente de creación.")
          : (en ? "Could not confirm the dataset." : "No se pudo confirmar el conjunto de datos.")}</span>
        {row.retryable !== false && <button type="button" className="btn btn-sm" disabled={busy}
          onClick={() => submit(`/api/family/dataset-exports/${encodeURIComponent(row.request_id)}/retry`, {})}>{en ? "Retry" : "Reintentar"}</button>}
      </>}
      <time className="help" dateTime={row.exported_at || row.movement_revision}>{new Date(row.exported_at || row.movement_revision).toLocaleString(en ? "en-GB" : "es-ES")}</time>
    </div>)}
    {show && <div>
      {!projects && !error && <p className="help" role="status">{en ? "Loading projects…" : "Cargando proyectos…"}</p>}
      {projects?.length === 0 && <p className="help">{en ? "Create an active personal project to receive the table." : "Crea un proyecto personal activo para recibir la tabla."}</p>}
      {projects?.length > 0 && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (current) void submit(path, { project: current.project });
      }}>
        <Field label={en ? "Project" : "Proyecto"} className="min-w-0 flex-1">
          <select className="field" value={selected} onChange={(event) => setSelected(event.target.value)} disabled={busy} required>
            <option value="">{en ? "Choose project" : "Elige un proyecto"}</option>
            {projects.map(({ project, name }) => <option key={project.uri} value={project.uri}>{name}</option>)}
          </select>
        </Field>
        <button className="btn btn-primary" disabled={busy || !current}>{submitLabel}</button>
      </form>}
      {!busy && <button className="btn-link mt-2" type="button" onClick={() => { setShow(false); setError(null); }}>{en ? "Close" : "Cerrar"}</button>}
    </div>}
    {busy && <p className="help" role="status">{en ? "Sending table…" : "Enviando tabla…"}</p>}
    {error && <p className="expense" role="alert">
      {error === "projects" ? (en ? "Could not load projects." : "No se pudieron cargar los proyectos.")
        : error === "history" ? (en ? "Could not load deliveries." : "No se pudieron cargar los envíos.")
        : (en ? "Could not send this revision." : "No se pudo enviar esta revisión.")}
      {error !== "send" && <> <button className="btn-link" type="button" onClick={() => { setError(null); void (error === "projects" ? getProjects() : refresh()); }}>{en ? "Retry" : "Reintentar"}</button></>}
    </p>}
  </section>;
}
