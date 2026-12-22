import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { isEnglish, productRequest } from "../product-api.js";
import { dateLabel, formatCents, today } from "../format.js";
import { useCopilotContext, useCopilotRefresh } from "../copilot-hooks.js";
import { Field, Section } from "./ui.jsx";
import FamilyDocumentSearch from "./FamilyDocumentSearch.jsx";

export default function PaymentLookup({ accounts, onLinked, onClose }) {
  const en = isEnglish();

  const [form, setForm] = useState({ amount: "", date: today(), merchant: "", currency: "", doc_ref: "", label: "" });
  const [choosingDocument, setChoosingDocument] = useState(false);
  const [result, setResult] = useState(null);
  const [request, setRequest] = useState(null);
  const generation = useRef(0);
  const key = JSON.stringify(form);
  const current = result?.key === key ? result : null;
  const busy = request?.key === key && request.loading;
  const error = request?.key === key ? request.error : "";
  const currencies = [...new Set(accounts.map((account) => account.currency))].sort();

  const invalidate = () => { generation.current++; setResult(null); setRequest(null); };
  const change = (field) => (event) => {
    const value = event.target.value;
    invalidate();
    setForm((previous) => ({ ...previous, [field]: value, label: field === "doc_ref" ? "" : previous.label }));
  };

  useEffect(() => () => { generation.current++; }, []);
  useCopilotRefresh(invalidate);
  useCopilotContext(() => ({ view: { payment_lookup: { ...form, days: 5, ...(current ? { count: current.data.count } : {}) } } }));

  const search = async (criteria = form, txId) => {
    const ticket = ++generation.current;
    const searchKey = JSON.stringify(criteria);
    if (!txId) setResult(null);
    setRequest({ key: searchKey, loading: true });
    try {
      const data = criteria.doc_ref.trim() ? await productRequest("/api/family/documents/link-payment", "POST", { ...criteria, tx_id: txId })
        : await api.paymentLookup(criteria);
      if (data.state === "linked") onLinked?.();
      if (ticket !== generation.current) return;
      setResult({ key: searchKey, data });
      setRequest(null);
    } catch (failure) {
      if (ticket === generation.current) setRequest({ key: searchKey, loading: false, error: failure.message });
    }
  };

  const selectDocument = (doc) => {
    invalidate();
    const next = { ...form, doc_ref: doc.uri, label: doc.title };
    setForm(next);
    setChoosingDocument(false);
    if (next.amount.trim() && next.date) return search(next);
  };

  return <div id="payment-lookup">
      <Section>
        <form onSubmit={(event) => { event.preventDefault(); void search(); }} className="k-forma">
          <Field className="min-w-0" label={en ? "Payment amount" : "Importe del pago"}><input className="h-campo num" inputMode="decimal" placeholder={en ? "54.99" : "54,99"} value={form.amount} onChange={change("amount")} required /></Field>
          <Field className="min-w-0" label={en ? "Reference date" : "Fecha de referencia"}><input className="h-campo" type="date" value={form.date} onChange={change("date")} required /></Field>
          <Field className="min-w-0" label={en ? "Merchant (optional)" : "Comercio (opcional)"}><input className="h-campo" value={form.merchant} onChange={change("merchant")} maxLength={120} /></Field>
          <Field className="min-w-0" label={en ? "Currency" : "Moneda"}><select className="h-sel" value={form.currency} onChange={change("currency")}><option value="">{en ? "All currencies" : "Todas las monedas"}</option>{currencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></Field>
          <Field label={en ? "Document address (optional)" : "Dirección del justificante (opcional)"} className="k-todo">
            <input className="h-campo min-w-0" value={form.doc_ref} onChange={change("doc_ref")} placeholder="hoard://" />
          </Field>
          <button type="submit" className="h-btn h-btn-1" disabled={busy}>{busy ? (en ? "Looking up payment…" : "Buscando…") :
            form.doc_ref.trim() ? (en ? "Find and link" : "Buscar y vincular") : (en ? "Find matches" : "Buscar coincidencias")}</button>
        </form>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className="h-btn" aria-expanded={choosingDocument} onClick={() => setChoosingDocument((value) => !value)}>
            {choosingDocument ? (en ? "Close document search" : "Cerrar búsqueda de justificante") :
              (en ? "Find a document in memory" : "Buscar justificante en memoria")}
          </button>
          {form.label && <span className="h-sub min-w-0 break-words" role="status">{form.label}</span>}
        </div>
        {choosingDocument && <FamilyDocumentSearch disabled={busy} onSelect={selectDocument} />}
        {error && <p className="expense mt-3" role="alert">{en ? "Could not finish the search or link." : "No se pudo completar la búsqueda o el vínculo."}</p>}
        {current?.data.state === "linked" && <div className="mt-4 flex flex-wrap items-center gap-2" role="status">
          <span>{en ? "Document linked." : "Justificante vinculado."}</span>
          <a className="k-link" href={current.data.movement_path}>{en ? "Open movement" : "Abrir movimiento"}</a>
        </div>}
        {current?.data.matches && <div className="mt-4" aria-live="polite">
          {current.data.count > 0 && <p className="h-sub mb-2">{current.data.state === "choose"
            ? (en ? "Choose the movement for this document." : "Elige el movimiento al que corresponde el justificante.")
            : (en ? `${current.data.count} matches, best scores first.` : `${current.data.count} coincidencias, ordenadas por puntuación.`)}</p>}
          {current.data.matches.length ? <ul className="k-lista border-y" style={{ borderColor: "var(--line)" }} aria-label={en ? "Matching payments" : "Pagos candidatos"}>
            {current.data.matches.map((match) => <li className="grid gap-x-4 gap-y-2 py-3 lg:grid-cols-[minmax(0,1fr)_auto_auto]" key={match.tx_id}>
              <div className="min-w-0">
                <strong className="break-words">{match.merchant || (en ? "No description" : "Sin concepto")}</strong>
                <div className="h-sub break-words"><time dateTime={match.date}>{dateLabel(match.date)}</time>, {match.account}</div>
              </div>
              <div className="flex flex-wrap items-baseline gap-x-3 lg:flex-col lg:items-end">
                <strong className="num">{en ? new Intl.NumberFormat("en-GB", { style: "currency", currency: match.currency }).format(match.amount_cents / 100)
                  : formatCents(match.amount_cents, match.currency)}</strong>
                <span className="h-sub">{en ? "Match" : "Coincide"} {Math.round(match.score * 100)} %</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a className="h-btn" onClick={onClose} href={`#/movimientos?tx=${encodeURIComponent(match.tx_id)}`}>{en ? "Open movement" : "Abrir movimiento"}</a>
                {current.data.state === "choose" && <button className="h-btn h-btn-1" type="button" disabled={busy} onClick={() => search(form, match.tx_id)}>{en ? "Link here" : "Vincular aquí"}</button>}
              </div>
            </li>)}
          </ul> : <p className="h-sub">{en ? "No matching payments for this amount, date and currency." : "No hay pagos que coincidan con el importe, la fecha y la moneda."}</p>}
        </div>}
      </Section>
  </div>;
}
