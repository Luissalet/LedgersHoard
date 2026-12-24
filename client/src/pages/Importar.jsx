import { familyLanguage, useAddressParam } from "../components/FamilyArrival.jsx";
import ImportBatch from "../components/ImportBatch.jsx";
import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../App.jsx";
import { Page, Section, Field, Empty, useAction } from "../components/ui.jsx";
import { formatCents, dateLabel } from "../format.js";
import { useCopilotContext, useCopilotRefresh } from "../copilot-hooks.js";

const FIELDS = [
  ["date", "Fecha"],
  ["amount", "Importe (con signo)"],
  ["debit", "Cargo / Debe"],
  ["credit", "Abono / Haber"],
  ["description", "Concepto"],
  ["counterparty", "Contraparte"],
];

export default function Importar() {
  const { accounts, categories, settings, refresh, notify } = useApp();
  const symbol = settings?.currency_symbol || "€";
  const active = accounts.filter((a) => !a.archived);
  const en = familyLanguage() === "en";
  const [csv, setCsv] = useState("");
  const [filename, setFilename] = useState("");
  const [accountId, setAccountId] = useState(active[0]?.id || "");
  const [categoryId, setCategoryId] = useState("");
  const [mapping, setMapping] = useState({});
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState(false);
  const addressed = useAddressParam("batch");
  const [run, busy] = useAction(notify);
  const [tick, setTick] = useState(0);   // bumped when the assistant finishes a turn
  useCopilotRefresh(() => setTick((t) => t + 1));
  useCopilotContext(() => ({
    view: { account_id: accountId },
    editors: csv.trim() ? [{ kind: "csv-import", object_id: null, dirty: true, fields: { filename, account_id: accountId, category_id: categoryId, mapping, csv_characters: csv.length, preview_rows: preview?.rows?.length ?? preview?.total ?? null } }] : [],
  }));

  useEffect(() => {
    if (addressed) return;
    let current = true;
    setHistoryError(false);
    api.imports.list().then((items) => { if (current) setHistory(items); })
      .catch(() => { if (current) setHistoryError(true); });
    return () => { current = false; };
  }, [addressed, result, tick]);

  const doPreview = async (overrides = {}) => {
    if (!csv.trim()) return notify({ kind: "error", text: "Pega el CSV o elige un archivo." });
    const next = { ...mapping, ...overrides };
    const out = await run(() => api.imports.preview({ csv, mapping: next, account_id: accountId }));
    if (out) { setPreview(out); setMapping(out.mapping); setResult(null); }
  };

  const setMap = (field) => async (e) => {
    const value = e.target.value;
    const next = { ...mapping, [field]: value };
    if (field === "amount" && value) { next.debit = ""; next.credit = ""; }
    if ((field === "debit" || field === "credit") && value) next.amount = "";
    setMapping(next);
    await doPreview(next);
  };

  const useFile = async (file) => {
    if (!file) return;
    setFilename(file.name);
    setCsv(await file.text());
    setPreview(null);
  };
  const onFile = (e) => useFile(e.target.files?.[0]);

  // A statement dropped anywhere on this page is taken as if it had been chosen.
  const [over, setOver] = useState(false);
  const take = useRef(useFile);
  take.current = useFile;
  const canTake = !addressed && active.length > 0;
  useEffect(() => {
    if (!canTake) return;
    let depth = 0;
    const carries = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");
    const enter = (e) => { if (carries(e)) { e.preventDefault(); depth += 1; setOver(true); } };
    const move = (e) => { if (carries(e)) e.preventDefault(); };
    const leave = (e) => { if (carries(e)) { depth = Math.max(0, depth - 1); if (!depth) setOver(false); } };
    const drop = (e) => {
      if (!carries(e)) return;
      e.preventDefault(); depth = 0; setOver(false);
      const file = Array.from(e.dataTransfer.files).find((f) => /\.(csv|txt|ofx|qfx)$/i.test(f.name));
      if (file) take.current(file);
      else notify({ kind: "error", text: en ? "Only CSV or OFX/QFX statements." : "Solo extractos CSV u OFX/QFX." });
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", move);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", move);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      setOver(false);
    };
  }, [canTake, en, notify]);

  const commit = async () => {
    if (!accountId) return notify({ kind: "error", text: "Elige la cuenta de destino." });
    const out = await run(() => api.imports.commit({ csv, mapping, account_id: accountId, filename, category_id: categoryId || null }), "Importación completada.");
    if (out) { setResult(out); setPreview(null); refresh(); }
  };

  if (addressed) return <ImportBatch key={addressed} id={addressed} />;
  const newRows = preview && preview.rows_new + (preview.rows_matched_mail || 0) + (preview.rows_matched_manual || 0);
  const hasClosingBalance = preview?.ofx_statement?.statement_cents != null
    && preview.ofx_currency === accounts.find((account) => account.id === accountId)?.currency;

  return (
    <Page title="Importar extracto" description="Pega el CSV del banco o elige el archivo CSV u OFX/QFX. Se detectan separador, cabecera, fechas y decimales; ajusta el mapeo si hace falta. Las filas ya importadas se omiten y los pagos que ya tenías apuntados (del correo o a mano) se casan con su fila del banco en vez de duplicarse.">
      {over && <div className="panel-white" role="status" style={{ position: "fixed", left: "50%", bottom: 84, transform: "translateX(-50%)", zIndex: 60, pointerEvents: "none", border: "1px dashed var(--accent)", whiteSpace: "nowrap" }}>{en ? "Drop the statement" : "Suelta el extracto"}</div>}
      {historyError && <p role="alert" className="help">No se pudo cargar el historial. <button className="btn-link" type="button" onClick={() => setTick((value) => value + 1)}>Reintentar</button></p>}
      {!active.length ? (
        <Empty text="Necesitas una cuenta a la que importar." action={<a href="#/cuentas" className="btn btn-primary">Crear cuenta</a>} />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Section title="1. Archivo">
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr]">
              <Field label="Archivo CSV u OFX"><input type="file" accept=".csv,.txt,.ofx,.qfx,text/csv,application/x-ofx" className="field" onChange={onFile} /></Field>
              <Field label="Cuenta de destino">
                <select className="field" value={accountId} onChange={(e) => { setAccountId(e.target.value); setPreview(null); }}>
                  {active.map((a) => <option key={a.id} value={a.id} translate="no">{a.name}</option>)}
                </select>
              </Field>
              <Field label="Categoría por defecto" help="Opcional; puedes recategorizar después.">
                <select className="field" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="">Sin categoría</option>
                  {categories.filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id} translate="no">{c.name}</option>)}
                </select>
              </Field>
            </div>
            <Field label="O pega el texto" className="mt-3">
              <textarea className="field font-mono text-[12px]" rows={6} value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); }} placeholder={"Fecha;Concepto;Importe\n03/09/2026;SUPERMERCADO EJEMPLO;-42,10"} />
            </Field>
            <div className="mt-3"><button type="button" className="btn btn-primary" onClick={() => doPreview()} disabled={busy || !csv.trim()}>Analizar</button></div>
          </Section>

          {preview && (
            <Section title="2. Mapeo y vista previa" aside={<span className="help">{preview.format === "ofx" ? `extracto OFX${preview.ofx_currency ? ` en ${preview.ofx_currency}` : ""}` : <>separador «{preview.delimiter === "\t" ? "tab" : preview.delimiter}» · {preview.hasHeader ? "con cabecera" : "sin cabecera"}</>}</span>}>
              {preview.format === "ofx" && preview.ofx_currency && accounts.find((a) => a.id === accountId)?.currency !== preview.ofx_currency && (
                <p className="mb-3 text-[13px]" style={{ color: "var(--warn-ink)" }}>El extracto está en {preview.ofx_currency} y la cuenta elegida en {accounts.find((a) => a.id === accountId)?.currency}. Los importes no se convierten.</p>
              )}
              {preview.format !== "ofx" && <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-7">
                {FIELDS.map(([key, label]) => (
                  <Field key={key} label={label}>
                    <select className="field field-sm" value={mapping[key] || ""} onChange={setMap(key)}>
                      <option value="">—</option>
                      {preview.columns.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </Field>
                ))}
                <Field label="Decimal">
                  <select className="field field-sm" value={mapping.decimal || ","} onChange={setMap("decimal")}>
                    <option value=",">coma (12,50)</option>
                    <option value=".">punto (12.50)</option>
                  </select>
                </Field>
              </div>}
              <label className="mt-2 inline-flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={!!mapping.invert} onChange={(e) => { const next = { ...mapping, invert: e.target.checked }; setMapping(next); doPreview(next); }} />
                Invertir signo (el banco muestra los gastos en positivo)
              </label>
              <div className="mt-4 flex flex-wrap gap-2 text-[13px]">
                <span className="chip">{preview.rows_total} filas</span>
                <span className="chip chip-income">{preview.rows_new} nuevas</span>
                <span className="chip chip-warn">{preview.rows_duplicate} duplicadas</span>
                {preview.rows_matched_mail > 0 && <span className="chip" title="Pagos ya apuntados desde el correo: se quedan en un solo movimiento con la fecha y el importe del banco">{preview.rows_matched_mail} ya apuntadas desde el correo</span>}
                {preview.rows_matched_manual > 0 && <span className="chip" title="Movimientos que apuntaste a mano en esta cuenta con el mismo importe y fecha cercana: se casan con la fila del banco">{preview.rows_matched_manual} ya apuntadas a mano</span>}
                {preview.rows_invalid > 0 && <span className="chip chip-danger">{preview.rows_invalid} no reconocidas</span>}
              </div>
              <div className="-mx-2 mt-3 overflow-x-auto">
                <table className="table min-w-[600px]">
                  <thead><tr><th>#</th><th>Fecha</th><th className="r">Importe</th><th>Concepto</th><th>Contraparte</th><th>Estado</th></tr></thead>
                  <tbody>
                    {preview.sample.map((r) => (
                      <tr key={r.row} style={r.error ? { color: "var(--danger-ink)" } : r.duplicate ? { opacity: 0.55 } : undefined}>
                        <td className="num">{r.row}</td>
                        <td className="num">{r.date ? dateLabel(r.date) : "?"}</td>
                        <td className={`r num ${r.amount_cents < 0 ? "expense" : "income"}`}>{r.amount_cents != null ? formatCents(r.amount_cents, symbol) : "?"}</td>
                        <td className="max-w-[260px] truncate" title={r.description}>{r.description}</td>
                        <td className="max-w-[180px] truncate">{r.counterparty !== r.description ? r.counterparty : ""}</td>
                        <td>{r.error ? <span className="chip chip-danger">{r.error}</span> : r.duplicate ? <span className="chip chip-warn">Duplicada</span> : r.matched_mail ? <span className="chip">Del correo</span> : r.matched_manual ? <span className="chip">Apuntada a mano</span> : <span className="chip chip-income">Nueva</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {preview.rows_total > 20 && <p className="help mt-2">Se muestran las 20 primeras filas.</p>}
              </div>
              <div className="mt-4 flex items-center gap-3">
                <button type="button" className="btn btn-primary" onClick={commit} disabled={busy || (!newRows && !hasClosingBalance)}>
                  {!newRows && hasClosingBalance ? (en ? "Save statement for reconciliation" : "Guardar extracto para cuadrar")
                    : preview.rows_new > 0 ? `Importar ${preview.rows_new} movimientos` : "Casar con lo apuntado"}{(preview.rows_matched_mail || 0) + (preview.rows_matched_manual || 0) > 0 && preview.rows_new > 0 ? ` y casar ${(preview.rows_matched_mail || 0) + (preview.rows_matched_manual || 0)}` : ""}
                </button>
                {!newRows && !hasClosingBalance && <span className="help">Nada nuevo que importar.</span>}
              </div>
            </Section>
          )}

          {result && (
            <Section title="3. Resultado">
              <p className="text-[13px]">Añadidos <strong>{result.rows_added}</strong> · omitidos por duplicado <strong>{result.rows_skipped}</strong>{result.matched_mail > 0 && <> · casados con el correo <strong>{result.matched_mail}</strong></>}{result.matched_manual > 0 && <> · casados con lo apuntado a mano <strong>{result.matched_manual}</strong></>}{result.rows_invalid > 0 && <> · no reconocidos <strong>{result.rows_invalid}</strong></>}.</p>
              <a href={result.path} className="btn mt-3">Ver movimientos del lote</a>
            </Section>
          )}

          {history?.length > 0 && (
            <Section title="Importaciones anteriores">
              <div className="overflow-x-auto"><table className="table">
                <thead><tr><th>Fecha</th><th>Archivo</th><th className="r">Filas</th><th className="r">Añadidas</th><th className="r">Omitidas</th></tr></thead>
                <tbody>
                  {history.map((h) => (
                    <tr data-hoard-thing={`hoard://ledger/import/${h.id}`} data-hoard-type="data" data-hoard-title={h.filename || "Extracto pegado"} key={h.id}><td className="num">{h.created_at.slice(0, 16).replace("T", " ")}</td><td><a href={h.path} className="btn-link">{h.filename || "Extracto pegado"}</a></td><td className="r num">{h.rows_total}</td><td className="r num">{h.rows_added}</td><td className="r num">{h.rows_skipped}</td></tr>
                  ))}
                </tbody>
              </table></div>
            </Section>
          )}
        </div>
      )}
    </Page>
  );
}
