import React, { useEffect, useRef, useState } from "react";
import { FamilyAnchor } from "./FamilyLinks.jsx";
import { Field } from "./ui.jsx";
import { isEnglish, productRequest } from "../product-api.js";
import { useCopilotRefresh } from "../copilot-hooks.js";

const address = (ref) => ref.locator ? `${ref.uri}#${ref.locator}` : ref.uri;
const key = () => Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16)).join("-");
const blank = () => ({ id: key(), uri: "", revision: "", received: "", unit: "", paid: "" });

export default function PurchaseReconciliation({ entryId }) {
  const en = isEnglish();
  const path = `/api/entries/${encodeURIComponent(entryId)}/purchase-reconciliations`;
  const [detail, setDetail] = useState(null);
  const [report, setReport] = useState(null);
  const [lines, setLines] = useState(null);
  const [busy, setBusy] = useState(false);
  const requestId = useRef("");
  const generation = useRef(0);

  const load = async () => {
    const ticket = ++generation.current;
    try {
      const current = await productRequest(path);
      if (ticket === generation.current) {
        setDetail(current);
        setReport((previous) => previous === "load" ? null : previous);
      }
    } catch {
      if (ticket === generation.current) setReport("load");
    }
  };
  useEffect(() => { void load(); return () => { generation.current++; }; }, [path]);
  useCopilotRefresh(load);

  const change = (id, field, value) => {
    requestId.current = key();
    setLines((current) => current.map((line) => line.id === id ? { ...line, [field]: value } : line));
  };
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setReport(null);
    const scale = 10 ** new Intl.NumberFormat(en ? "en-GB" : "es-ES", { style: "currency", currency: detail.currency })
      .resolvedOptions().maximumFractionDigits;
    const input = {
      request_id: requestId.current,
      lines: lines.map((row) => ({
        line_id: row.id, item: { uri: row.uri.trim(), revision: row.revision.trim() },
        received: Number(row.received), unit: row.unit.trim(), paid_minor: Math.round(Number(row.paid) * scale),
      })),
    };
    try {
      const result = await productRequest(path, "POST", input);
      if (result.status !== "done") { setReport(result.code); return; }
      setLines(null);
      setReport("saved");
      await load();
    } catch { setReport("save"); }
    finally { setBusy(false); }
  };
  const money = (minor, currency) => {
    const format = new Intl.NumberFormat(en ? "en-GB" : "es-ES", { style: "currency", currency });
    return format.format(minor / 10 ** format.resolvedOptions().maximumFractionDigits);
  };

  return <section className="space-y-3 border-t pt-4" style={{ borderColor: "var(--line)" }}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{en ? "Purchase reconciliation" : "Conciliación de compras"}</h3>
      {detail && !lines && <button type="button" className="btn btn-sm" onClick={() => {
        requestId.current = key(); setLines([blank()]); setReport(null);
      }}>{en ? "Reconcile lines" : "Conciliar líneas"}</button>}
    </div>
    {!detail && !report && <p className="help" role="status">{en ? "Loading reconciliation…" : "Cargando conciliación…"}</p>}
    {report === "load" && <p className="expense" role="alert">{en ? "Could not load reconciliations." : "No se pudo cargar la conciliación."} <button type="button" className="btn-link" onClick={() => { setReport(null); void load(); }}>{en ? "Retry" : "Reintentar"}</button></p>}
    {detail && <>
      <dl className="flex flex-wrap gap-x-6 text-[13px]">
        <div><dt className="help">{en ? "Reconciled" : "Conciliado"}</dt><dd className="num font-semibold">{money(detail.matched_minor, detail.currency)}</dd></div>
        <div><dt className="help">{en ? "Remaining on the movement" : "Pendiente en el movimiento"}</dt><dd className="num font-semibold">{money(detail.remaining_minor, detail.currency)}</dd></div>
      </dl>
      {detail.receipts.length === 0 && !lines && <p className="help">{en ? "No purchase lines have been reconciled." : "Aún no hay líneas de compra conciliadas."}</p>}
      {detail.receipts.map((receipt) => <div key={receipt.request_id} className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <time className="help" dateTime={receipt.created_at}>{new Date(receipt.created_at).toLocaleDateString(en ? "en-GB" : "es-ES")}</time>
          {receipt.document && <FamilyAnchor className="btn-link" uri={address(receipt.document)}>{en ? "Open supporting document" : "Abrir justificante"}</FamilyAnchor>}
          {!receipt.origin.uri.startsWith("hoard://ledger/tx/") && <FamilyAnchor className="btn-link" uri={address(receipt.origin)}>{en ? "Open source" : "Abrir origen"}</FamilyAnchor>}
        </div>
        <ul className="space-y-1">
          {receipt.lines.map((line) => <li className="flex flex-wrap items-baseline justify-between gap-x-4 text-[13px]" key={line.line_id}>
            <FamilyAnchor className="btn-link min-w-0" uri={address(line.item)}>{line.item.uri}</FamilyAnchor>
            <span className="help">{line.received} {line.unit}</span>
            <span className="num">{line.paid_minor ? money(line.paid_minor, receipt.currency) : (en ? "Pending payment" : "Pendiente de pago")}</span>
          </li>)}
        </ul>
      </div>)}
    </>}
    {lines && <form onSubmit={submit} className="space-y-3">
      <fieldset className="space-y-3" disabled={busy}>
        {lines.map((line) => <div className="grid gap-2 sm:grid-cols-3" key={line.id}>
          <Field className="sm:col-span-2" label={en ? "Item address" : "Dirección del artículo"}><input className="field" placeholder="hoard://" value={line.uri} onChange={(e) => change(line.id, "uri", e.target.value)} required /></Field>
          <Field label={en ? "Item revision" : "Revisión del artículo"}><input className="field" value={line.revision} onChange={(e) => change(line.id, "revision", e.target.value)} required /></Field>
          <Field label={en ? "Quantity received" : "Cantidad recibida"}><input className="field" type="number" step="any" min="0" value={line.received} onChange={(e) => change(line.id, "received", e.target.value)} required /></Field>
          <Field label={en ? "Unit" : "Unidad"}><input className="field" value={line.unit} onChange={(e) => change(line.id, "unit", e.target.value)} required /></Field>
          <Field label={en ? `Paid amount (${detail.currency})` : `Importe pagado (${detail.currency})`}><input className="field" type="number" step="any" min="0" value={line.paid} onChange={(e) => change(line.id, "paid", e.target.value)} required /></Field>
        </div>)}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => { requestId.current = key(); setLines([...lines, blank()]); }}>{en ? "Add line" : "Añadir línea"}</button>
          {lines.length > 1 && <button type="button" className="btn" onClick={() => { requestId.current = key(); setLines(lines.slice(0, -1)); }}>{en ? "Remove last line" : "Quitar última línea"}</button>}
          <button type="submit" className="btn btn-primary">{busy ? (en ? "Reconciling…" : "Conciliando…") : (en ? "Save reconciliation" : "Guardar conciliación")}</button>
          <button type="button" className="btn" onClick={() => { setLines(null); setReport(null); }}>{en ? "Cancel" : "Cancelar"}</button>
        </div>
      </fieldset>
    </form>}
    {report === "saved" && <p className="help" role="status">{en ? "Purchase lines reconciled." : "Líneas conciliadas."}</p>}
    {report && !["saved", "load"].includes(report) && <p className="expense" role="alert">{report === "amount_exceeds_movement" ?
      (en ? "The lines exceed the amount remaining on this movement." : "Las líneas superan el importe pendiente en este movimiento.") :
      (en ? "Could not reconcile the lines. Check their details and try again." : "No se pudieron conciliar las líneas. Revisa los datos y vuelve a intentarlo.")}</p>}
  </section>;
}
