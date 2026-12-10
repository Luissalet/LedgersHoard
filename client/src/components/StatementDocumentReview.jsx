import React, { useEffect, useState } from "react";
import EntryDocumentsDialog from "./EntryDocumentsDialog.jsx";
import { FamilyAnchor } from "./FamilyLinks.jsx";
import { isEnglish, productRequest } from "../product-api.js";
import { dateLabel } from "../format.js";
import { useCopilotRefresh } from "../copilot-hooks.js";

export default function StatementDocumentReview({ closingId, currency, onChanged }) {
  const en = isEnglish();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("missing");
  const [offset, setOffset] = useState(0);
  const [request, setRequest] = useState(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(null);
  useCopilotRefresh(() => setVersion((n) => n + 1));

  const key = `${filter}/${offset}/${version}`;
  const result = request?.key === key ? request : null;
  useEffect(() => {
    if (!open) return;
    let active = true;
    const query = new URLSearchParams({ documents: filter, offset: String(offset) });
    productRequest(`/api/statement-closings/${encodeURIComponent(closingId)}/document-review?${query}`)
      .then((data) => { if (active) setRequest({ key, data }); })
      .catch(() => { if (active) setRequest({ key, error: true }); });
    return () => { active = false; };
  }, [open, closingId, filter, offset, key]);

  const saved = ({ docs }) => {
    const id = editing.id;
    setEditing((current) => current?.id === id ? { ...current, docs } : current);
    setOffset(0);
    setVersion((n) => n + 1);
    onChanged();
  };

  const amount = new Intl.NumberFormat(en ? "en-GB" : "es-ES", { style: "currency", currency });
  const title = en ? "Review expense documents" : "Revisar justificantes de gastos";

  return <>
    <details className="space-y-3 border-t pt-4" style={{ borderColor: "var(--line)" }} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">{title}</summary>
      <div className="flex flex-wrap gap-2" aria-label={en ? "Document filter" : "Filtrar justificantes"}>
        {[
          ["missing", en ? "Missing document" : "Sin justificante"],
          ["linked", en ? "Document linked" : "Con justificante"],
          ["all", en ? "All expenses" : "Todos los gastos"],
        ].map(([value, label]) => <button key={value} type="button" className={`btn btn-sm ${filter === value ? "btn-primary" : ""}`}
          aria-pressed={filter === value} onClick={() => { setOffset(0); setFilter(value); }}>{label}</button>)}
      </div>
      {open && !result && <p className="help" role="status">{en ? "Loading expenses…" : "Cargando gastos…"}</p>}
      {result?.error && <p className="expense" role="alert">{en ? "Could not load expenses." : "No se pudieron cargar los gastos."}
        {" "}<button type="button" className="btn-link" onClick={() => setVersion((n) => n + 1)}>{en ? "Retry" : "Reintentar"}</button></p>}
      {result?.data && <>
        <p className="help text-[13px]" role="status">
          {en ? `${result.data.counts.missing} without a document · ${result.data.counts.linked} with a document`
            : `${result.data.counts.missing} sin justificante · ${result.data.counts.linked} con justificante`}
        </p>
        {!result.data.items.length && <p className="help">{en ? "No expenses in this selection." : "No hay gastos en esta selección."}</p>}
        {result.data.items.length > 0 && <ul className="divide-y border-y" style={{ borderColor: "var(--line)" }}>
          {result.data.items.map((entry) => <li className="space-y-2 py-3 text-[13px]" key={entry.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="min-w-0 break-words">
                <a className="btn-link font-semibold" href={entry.movement_path}>{entry.counterparty || (en ? "Open movement" : "Abrir movimiento")}</a>
                <time className="help ml-2" dateTime={entry.date}>{dateLabel(entry.date)}</time>
              </div>
              <span className="num">{amount.format(entry.amount_cents / 100)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {entry.docs.map((doc) => <FamilyAnchor uri={doc.ref} key={doc.ref} className="btn-link min-w-0 break-all">
                {doc.label || (en ? "Open document" : "Abrir documento")}
              </FamilyAnchor>)}
              <button type="button" className="btn btn-sm" onClick={() => setEditing(entry)}>{en ? "Link document" : "Vincular justificante"}</button>
            </div>
          </li>)}
        </ul>}
        {(offset > 0 || result.data.nextOffset !== null) && <div className="flex flex-wrap gap-2">
          {offset > 0 && <button type="button" className="btn btn-sm" onClick={() => setOffset(Math.max(0, offset - result.data.limit))}>
            {en ? "Previous expenses" : "Gastos anteriores"}
          </button>}
          {result.data.nextOffset !== null && <button type="button" className="btn btn-sm" onClick={() => setOffset(result.data.nextOffset)}>
            {en ? "More expenses" : "Más gastos"}
          </button>}
        </div>}
      </>}
    </details>
    {editing && <EntryDocumentsDialog key={editing.id} entry={editing} currency={currency} onClose={() => setEditing(null)} onSaved={saved} />}
  </>;
}
