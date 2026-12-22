import { useAddressParam } from "../components/FamilyArrival.jsx";
import ImportBatch from "../components/ImportBatch.jsx";
import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { Page, Section, Field, Empty, useAction } from "../components/ui.jsx";
import { Icon16 } from "../components/kit.jsx";
import { formatCents, dateLabel, dateShort } from "../format.js";
import { useCopilotContext, useCopilotRefresh } from "../copilot-hooks.js";

const FIELDS = [
  ["date", "Fecha"],
  ["amount", "Importe"],
  ["debit", "Cargo"],
  ["credit", "Abono"],
  ["description", "Concepto"],
  ["counterparty", "Con quién"],
];

export default function Importar() {
  const { accounts, categories, settings, refresh, notify } = useApp();
  const symbol = settings?.currency_symbol || "€";
  const active = accounts.filter((a) => !a.archived);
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

  const doPreview = async (overrides = {}, into = accountId, text = csv) => {
    const next = { ...mapping, ...overrides };
    const out = await run(() => api.imports.preview({ csv: text, mapping: next, account_id: into }));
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

  const [over, setOver] = useState(false);
  const take = async (file) => {
    if (!file) return;
    const text = await file.text();
    setFilename(file.name); setCsv(text); setMapping({}); setResult(null);
    if (text.trim()) await doPreview({ date: "", amount: "", debit: "", credit: "", description: "", counterparty: "" }, accountId, text);
  };

  const commit = async () => {
    if (!accountId) return notify({ kind: "error", text: "Elige la cuenta de destino." });
    const out = await run(() => api.imports.commit({ csv, mapping, account_id: accountId, filename, category_id: categoryId || null }), "Extracto importado.");
    if (out) { setResult(out); setPreview(null); setCsv(""); setFilename(""); refresh(); }
  };

  if (addressed) return <ImportBatch key={addressed} id={addressed} />;
  const newRows = preview && preview.rows_new + (preview.rows_matched_mail || 0) + (preview.rows_matched_manual || 0);
  const hasClosingBalance = preview?.ofx_statement?.statement_cents != null
    && preview.ofx_currency === accounts.find((account) => account.id === accountId)?.currency;

  const account = accounts.find((a) => a.id === accountId);
  const matched = preview ? (preview.rows_matched_mail || 0) + (preview.rows_matched_manual || 0) : 0;
  const unit = account?.currency && account.currency !== "EUR" ? account.currency : symbol;
  const target = <>
    <Field label="A la cuenta"><select className="h-sel" value={accountId} onChange={(e) => { setAccountId(e.target.value); if (preview) doPreview({}, e.target.value); }}>{active.map((a) => <option key={a.id} value={a.id} translate="no">{a.name}</option>)}</select></Field>
    <Field label="Si no se sabe la categoría"><select className="h-sel" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">Sin categoría</option>{categories.filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id} translate="no">{c.name}</option>)}</select></Field>
  </>;
  return (
    <Page title="Importar" actions={preview && <><button type="button" className="h-btn" onClick={() => { setPreview(null); setCsv(""); setFilename(""); }}>Otro extracto</button>
      <button type="button" className="h-btn h-btn-1" onClick={commit} disabled={busy || (!newRows && !hasClosingBalance)}>{!newRows && hasClosingBalance ? "Guardar para cuadrar" : preview.rows_new > 0 ? `Importar ${preview.rows_new}` : "Casar con lo apuntado"}</button></>}>
      {historyError && <p role="alert" className="h-error">No se pudo leer el historial. <button className="k-link" type="button" onClick={() => setTick((value) => value + 1)}>Reintentar</button></p>}
      {!active.length ? <Empty text="Hace falta una cuenta" action={<a href="#/cuentas" className="h-btn h-btn-1">Crear cuenta</a>} /> : <>
        {result && <div className="h-aviso k-aviso-0" role="status"><span className="h-crece">{[`${result.rows_added} añadidos`, result.rows_skipped > 0 && `${result.rows_skipped} ya estaban`, result.matched_mail > 0 && `${result.matched_mail} casados con el correo`, result.matched_manual > 0 && `${result.matched_manual} casados con lo apuntado`, result.matched_foreign > 0 && `${result.matched_foreign} en otra divisa, con su correo`, result.rows_invalid > 0 && `${result.rows_invalid} sin reconocer`].filter(Boolean).join(", ")}</span><a href={result.path} className="h-btn h-btn-s">Verlos</a></div>}
        {!preview && <Section>
          <label className={`k-soltar-f ${over ? "k-encima" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files?.[0]); }}>
            <Icon16 n="subir" size={20} /><b>{filename || "Suelta aquí el extracto del banco"}</b><span className="k-t2">CSV u OFX</span>
            <input type="file" accept=".csv,.txt,.ofx,.qfx,text/csv,application/x-ofx" onChange={(e) => { take(e.target.files?.[0]); e.target.value = ""; }} aria-label="Elegir el extracto" />
          </label>
          <div className="k-forma mt-3">{target}</div>
          <Field label="O pégalo" className="mt-3"><textarea className="h-campo k-mono" rows={5} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={"Fecha;Concepto;Importe\n03/09/2026;Mercado Central;-42,10"} /></Field>
          <div className="k-fila-c k-fin-c mt-2"><button type="button" className="h-btn" onClick={() => doPreview()} disabled={busy || !csv.trim()}>Leer</button></div>
        </Section>}
        {preview && <>
          <Section title={filename || "Extracto pegado"} aside={<span className="k-t2">{[`${preview.rows_total} filas`, `${preview.rows_new} nuevas`, preview.rows_duplicate > 0 && `${preview.rows_duplicate} ya estaban`, preview.rows_matched_mail > 0 && `${preview.rows_matched_mail} del correo`, preview.rows_matched_manual > 0 && `${preview.rows_matched_manual} apuntadas a mano`, preview.rows_invalid > 0 && `${preview.rows_invalid} sin reconocer`].filter(Boolean).join(", ")}</span>}>
            {preview.format === "ofx" && preview.ofx_currency && account?.currency !== preview.ofx_currency && <p className="k-malo">El extracto está en {preview.ofx_currency} y la cuenta en {account?.currency}. Los importes no se convierten.</p>}
            <div className="k-forma">{target}</div>
            {preview.format !== "ofx" && <details className="mt-3" open={!mapping.date || (!mapping.amount && !mapping.debit && !mapping.credit)}><summary>Qué hay en cada columna</summary>
              <div className="k-forma mt-2">{FIELDS.map(([key, label]) => (
                <Field key={key} label={label}><select className="h-sel" value={mapping[key] || ""} onChange={setMap(key)}><option value="">Ninguna</option>{preview.columns.map((c) => <option key={c} value={c} translate="no">{c}</option>)}</select></Field>))}
                <Field label="Decimales"><select className="h-sel" value={mapping.decimal || ","} onChange={setMap("decimal")}><option value=",">Con coma, 12,50</option><option value=".">Con punto, 12.50</option></select></Field></div>
              <label className="k-opcion"><input type="checkbox" role="switch" className="h-int" checked={!!mapping.invert} onChange={(e) => { const next = { ...mapping, invert: e.target.checked }; setMapping(next); doPreview(next); }} />El banco escribe los gastos en positivo</label></details>}
          </Section>
          <div className="k-rueda-x"><table className="h-tabla"><thead><tr><th>Fecha</th><th>Concepto</th><th>Estado</th><th className="r">Importe</th></tr></thead>
            <tbody>{preview.sample.map((r) => (
              <tr key={r.row} style={r.duplicate ? { opacity: 0.6 } : undefined}><td className="num">{r.date ? dateLabel(r.date) : "?"}</td>
                <td title={r.description} translate="no">{r.counterparty || r.description}{r.counterparty && r.counterparty !== r.description && <span className="k-t3"> {r.description}</span>}</td>
                <td>{r.error ? <span className="k-malo">{r.error}</span> : r.duplicate ? "Ya estaba" : r.matched_mail ? "Del correo" : r.matched_manual ? "Apuntada a mano" : "Nueva"}</td>
                <td className={`r num ${r.amount_cents > 0 ? "income" : ""}`}>{r.amount_cents != null ? formatCents(r.amount_cents, unit) : "?"}</td></tr>))}</tbody></table></div>
          {preview.rows_total > preview.sample.length && <p className="k-t2">Y {preview.rows_total - preview.sample.length} filas más.</p>}
          {matched > 0 && <p className="k-t2">Las que ya estaban apuntadas se quedan con la fecha y el importe del banco.</p>}
        </>}
        {!preview && history?.length > 0 && <Section title="Lo importado">
          <ul className="k-lista">{history.map((h) => <li key={h.id}><a className="h-fila k-par" href={h.path}><span className="num k-dia">{dateShort(h.created_at.slice(0, 10))}</span><span className="h-crece" translate={h.filename ? "no" : undefined}>{h.filename || "Extracto pegado"}</span><span className="num k-t2">{h.rows_added} de {h.rows_total}</span></a></li>)}</ul>
        </Section>}
      </>}
    </Page>
  );
}
