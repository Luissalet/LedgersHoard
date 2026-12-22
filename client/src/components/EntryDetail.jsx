import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { changedFields, rebaseForm } from "../copilot-context.js";
import { useCopilotContext } from "../copilot-hooks.js";
import { dateLabel, formatCents } from "../format.js";
import ChargeExplanation from "./ChargeExplanation.jsx";
import { AccountSelect, CategorySelect, draftFromEntry } from "./EntryRow.jsx";
import FamilyLinks, { FamilyAnchor, hasFamilyUri } from "./FamilyLinks.jsx";
import FamilyRelated from "./FamilyRelated.jsx";
import IncomeAllocation from "./IncomeAllocation.jsx";
import { Icon16, MenuButton } from "./kit.jsx";
import MovementDataset from "./MovementDataset.jsx";
import PurchaseReconciliation from "./PurchaseReconciliation.jsx";
import { ProposalAt, ProposalBar } from "./ProposalMarks.jsx";
import { Datum } from "./ui.jsx";

// What is half written in each movement, kept while the window is open: moving through the list loses nothing.
const halfWritten = new Map();
const initial = (entry) => ({ ...draftFromEntry(entry), tags: entry.tags || [] });

function useDraft(entry) {
  const [form, setForm] = useState(() => ({ ...initial(entry), ...halfWritten.get(entry.id) }));
  const base = useRef(null);
  if (base.current === null) base.current = initial(entry);
  const key = JSON.stringify(initial(entry));
  // The movement changed under the form (the assistant wrote it): untouched fields follow it, typed ones stay.
  useEffect(() => {
    const previous = base.current;
    base.current = initial(entry);
    setForm((f) => rebaseForm(previous, base.current, f));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const changes = changedFields(base.current, form);
  if (Object.keys(changes).length) halfWritten.set(entry.id, changes); else halfWritten.delete(entry.id);
  return { form, changes, set: (k, v) => setForm((f) => ({ ...f, [k]: v })), reset: () => setForm(base.current) };
}

function Tags({ value, onChange }) {
  const [text, setText] = useState("");
  const add = () => { const tag = text.trim(); setText(""); if (tag && !value.includes(tag)) onChange([...value, tag]); };
  return (
    <div className="k-chips">
      {value.map((tag) => <span key={tag} className="h-ins" translate="no">{tag}<button type="button" className="k-quita" aria-label={`Quitar etiqueta ${tag}`} onClick={() => onChange(value.filter((t) => t !== tag))}><Icon16 n="x" size={11} /></button></span>)}
      <input className="h-campo" style={{ width: value.length ? 110 : "100%", minHeight: 24 }} value={text} maxLength={40} placeholder="Añadir" aria-label="Nueva etiqueta" list="ledger-tags"
        onChange={(e) => setText(e.target.value)} onBlur={add} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1)); }} />
    </div>
  );
}

function Splits({ entry, onSplit, version }) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    let alive = true;
    api.entries.splits(entry.id).then((r) => alive && setRows(r.splits || [])).catch(() => {});
    return () => { alive = false; };
  }, [entry.id, version]);
  if (!rows.length) return null;
  return (
    <section className="k-parte">
      <header><h3>Repartido con</h3><button type="button" className="h-btn h-btn-0 h-btn-s" onClick={() => onSplit(entry)}>Cambiar</button></header>
      <ul>{rows.map((x) => <li key={x.person} className="h-dato"><span translate="no">{x.person}</span><span className="num h-num">{x.share}</span></li>)}</ul>
    </section>
  );
}

/** One movement beside the list: its fields to edit in place and what hangs from it. */
export default function EntryDetail({ entry, unit, accounts, categories, items, onSave, onSplit, onDocuments, onReload, onClose, busy, proposals }) {
  const { pane } = useApp();
  const draft = useDraft(entry);
  const { form, set, changes } = draft;
  const dirty = Object.keys(changes).length > 0;
  const transfer = !!entry.transfer_id;
  useCopilotContext(() => ({ editors: dirty ? [{ kind: "entry-form", object_id: entry.id, dirty, fields: form, changed: changes }] : [] }));
  const save = async (event) => {
    event?.preventDefault();
    if (dirty && await onSave(entry.id, changes)) halfWritten.delete(entry.id);
  };
  const onKey = (event) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); save(); } };
  const from = { agent: "Lo apuntó el asistente", mail: "Del correo", import: "De un extracto" }[entry.source];
  const at = (field) => <ProposalAt store={proposals} path={field} />;
  return (
    <form style={{ display: "contents" }} onSubmit={save} onKeyDown={onKey}>
      <div className="k-insp-cab">
        <h2 translate={entry.counterparty ? "no" : undefined}>{entry.counterparty || (transfer ? "Traspaso" : "Sin concepto")}</h2>
        <MenuButton items={items} label="Más acciones" />
        {pane !== "inspector" && <button type="button" className="h-btn h-btn-0 h-btn-i" aria-label="Cerrar el detalle" title="Cerrar" onClick={onClose}><Icon16 n="x" /></button>}
      </div>
      <div className="h-rueda"><div className="k-insp">
        <ProposalBar store={proposals} />
        {transfer && <div className="k-importe">{formatCents(entry.amount_cents, unit)}</div>}
        <div>
          {transfer ? <>
            <Datum as="div" label="Fecha"><span>{dateLabel(entry.date)}</span></Datum>
            <Datum as="div" label="Cuenta"><span translate="no">{entry.account_name}</span></Datum>
          </> : <>
            <Datum label="Concepto"><input className="h-campo" value={form.counterparty} maxLength={200} data-first-field onChange={(e) => set("counterparty", e.target.value)} /></Datum>{at("counterparty")}
            <Datum label="Importe"><input className="h-campo num" inputMode="decimal" value={form.amount} required onChange={(e) => set("amount", e.target.value)} /></Datum>{at("amount")}
            <Datum label="Fecha"><input type="date" className="h-campo" value={form.date} required onChange={(e) => set("date", e.target.value)} /></Datum>{at("date")}
            <Datum label="Categoría"><CategorySelect value={form.category_id} onChange={(v) => set("category_id", v)} categories={categories} /></Datum>{at("category")}
            <Datum label="Cuenta"><AccountSelect value={form.account_id} onChange={(v) => set("account_id", v)} accounts={accounts} /></Datum>{at("account")}
            <Datum label="Nota" tall><textarea className="h-campo" rows={form.note.length > 60 ? 4 : 2} value={form.note} maxLength={2000} onChange={(e) => set("note", e.target.value)} /></Datum>{at("note")}
            <Datum as="div" label="Etiquetas" tall><Tags value={form.tags} onChange={(v) => set("tags", v)} /></Datum>{at("tags")}
          </>}
          {hasFamilyUri(entry.note) && <Datum as="div" label={transfer ? "Nota" : "Enlaces"} tall><FamilyLinks as="span" key={entry.note} translate="no">{entry.note}</FamilyLinks></Datum>}
          {from && <Datum as="div" label="Origen" tall><span>{from}{entry.imports?.length > 0 && entry.imports.map((batch) => <React.Fragment key={batch.id}>{" "}<a className="k-link" href={batch.path}>{batch.filename || "Extracto pegado"}</a></React.Fragment>)}</span></Datum>}
          {entry.receivables?.length > 0 && <Datum as="div" label={entry.receivables.length > 1 ? "Facturas" : "Factura"} tall><span>
            {entry.receivables.map((bill) => <a key={bill.id} className="k-link" style={{ display: "block" }} href={bill.path} translate="no">{[bill.client, bill.reference, bill.amount].filter(Boolean).join(", ")}</a>)}</span></Datum>}
        </div>
        {entry.docs?.length > 0 && <section className="k-parte">
          <header><h3>Papeles</h3><button type="button" className="h-btn h-btn-0 h-btn-s" onClick={() => onDocuments(entry)}>Cambiar</button></header>
          <ul className="space-y-1">{entry.docs.map((doc) => <li key={doc.ref} className="k-fila-c"><Icon16 n="documento" /><FamilyAnchor uri={doc.ref} className="k-link">{doc.label || "Documento"}</FamilyAnchor></li>)}</ul>
        </section>}
        {!transfer && <div className="k-fila-c">
          {!entry.docs?.length && <button type="button" className="h-btn h-btn-s" onClick={() => onDocuments(entry)}><Icon16 n="enlace" />Unir su recibo</button>}
          {entry.amount_cents < 0 && <button type="button" className="h-btn h-btn-s" onClick={() => onSplit(entry)}><Icon16 n="gente" />Repartir</button>}
        </div>}
        {!transfer && <Splits entry={entry} onSplit={onSplit} version={entry.updated_at} />}
        <IncomeAllocation entry={entry} onChanged={onReload} />
        {entry.amount_cents < 0 && !transfer && entry.counterparty && <ChargeExplanation key={entry.id} txId={entry.id} />}
        {!transfer && <FamilyRelated txId={entry.id} version={entry.updated_at} privateItem={!entry.family_related} />}
        <details className="k-parte">
          <summary>{entry.amount_cents < 0 && !transfer ? "Lo que se compró y sus datos" : "Sus datos"}</summary>
          <div className="space-y-3 mt-2">
            {entry.amount_cents < 0 && !transfer && <PurchaseReconciliation entryId={entry.id} />}
            <MovementDataset entryId={entry.id} />
          </div>
        </details>
      </div></div>
      {dirty && <div className="k-pie"><span className="h-crece" /><button type="button" className="h-btn h-btn-0" onClick={draft.reset}>Descartar</button><button type="submit" className="h-btn h-btn-1" disabled={busy}>Guardar</button></div>}
    </form>
  );
}
