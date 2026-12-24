import React, { useEffect, useState } from "react";
import { changedFields, rebaseForm } from "../copilot-context.js";
import { useCopilotContext } from "../copilot-hooks.js";
import { formatCents, centsToText, dateLabel } from "../format.js";
import FamilyLinks, { FamilyAnchor, hasFamilyUri } from "./FamilyLinks.jsx";
import FamilyRelated from "./FamilyRelated.jsx";
import ChargeExplanation from "./ChargeExplanation.jsx";
import PurchaseReconciliation from "./PurchaseReconciliation.jsx";
import MovementDataset from "./MovementDataset.jsx";
import IncomeAllocation from "./IncomeAllocation.jsx";
import { addressTarget, familyLanguage } from "./FamilyArrival.jsx";

export const CategorySelect = ({ value, onChange, categories, className = "", label }) => (
  <select className={`field field-sm ${className}`} value={value || ""} onChange={(e) => onChange(e.target.value || null)} aria-label={label || "Categoría"}>
    <option value="">{label || "Sin categoría"}</option>
    <optgroup label="Gastos">
      {categories.filter((c) => c.kind === "expense" && !c.archived).map((c) => <option key={c.id} value={c.id} translate="no">{c.name}</option>)}
    </optgroup>
    <optgroup label="Ingresos">
      {categories.filter((c) => c.kind === "income" && !c.archived).map((c) => <option key={c.id} value={c.id} translate="no">{c.name}</option>)}
    </optgroup>
  </select>
);

const AccountSelect = ({ value, onChange, accounts, className = "" }) => (
  <select className={`field field-sm ${className}`} value={value || ""} onChange={(e) => onChange(e.target.value)} aria-label="Cuenta">
    {!value && <option value="">Cuenta…</option>}
    {accounts.filter((a) => !a.archived || a.id === value).map((a) => <option key={a.id} value={a.id} translate="no">{a.name}</option>)}
  </select>
);

/** Editable cells shared by the quick-add row and the inline editor. */
export function EntryFields({ draft, setDraft, accounts, categories, onSubmit, onCancel, submitLabel, busy, autoFocus }) {
  const set = (k) => (v) => setDraft((d) => ({ ...d, [k]: v }));
  const onKey = (e) => {
    if (e.key === "Enter") { e.preventDefault(); onSubmit(); }
    if (e.key === "Escape" && onCancel) { e.preventDefault(); onCancel(); }
  };
  return (
    <>
      <td><input type="date" className="field field-sm" value={draft.date} onChange={(e) => set("date")(e.target.value)} onKeyDown={onKey} aria-label="Fecha" autoFocus={autoFocus} /></td>
      <td><input className="field field-sm num" inputMode="decimal" placeholder="-12,50" value={draft.amount} onChange={(e) => set("amount")(e.target.value)} onKeyDown={onKey} aria-label="Importe (negativo = gasto)" /></td>
      <td><AccountSelect value={draft.account_id} onChange={set("account_id")} accounts={accounts}  /></td>
      <td><CategorySelect value={draft.category_id} onChange={set("category_id")} categories={categories}  /></td>
      <td><input className="field field-sm" placeholder="Concepto" value={draft.counterparty} onChange={(e) => set("counterparty")(e.target.value)} onKeyDown={onKey} aria-label="Concepto" /></td>
      <td className="hidden lg:table-cell"><input className="field field-sm" placeholder="Nota" value={draft.note} onChange={(e) => set("note")(e.target.value)} onKeyDown={onKey} aria-label="Nota" /></td>
      <td className="whitespace-nowrap">
        <button type="button" className="btn btn-primary btn-sm" onClick={onSubmit} disabled={busy}>{submitLabel}</button>
        {onCancel && <button type="button" className="btn btn-sm ml-1" onClick={onCancel}>Cancelar</button>}
      </td>
    </>
  );
}

/** Stacked variant of the quick-add row for narrow screens. */
export function EntryForm({ draft, setDraft, accounts, categories, onSubmit, onCancel, submitLabel, busy, autoFocus }) {
  const set = (k) => (v) => setDraft((d) => ({ ...d, [k]: v }));
  return (
    <form onKeyDown={(event) => { if (onCancel && event.key === "Escape") { event.stopPropagation(); onCancel(); } }} className="panel grid grid-cols-2 gap-2" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <input autoFocus={autoFocus} type="date" className="field field-sm" value={draft.date} onChange={(e) => set("date")(e.target.value)} aria-label="Fecha" required />
      <input className="field field-sm num" inputMode="decimal" placeholder="Importe: -12,50" value={draft.amount} onChange={(e) => set("amount")(e.target.value)} aria-label="Importe (negativo = gasto)" required />
      <AccountSelect value={draft.account_id} onChange={set("account_id")} accounts={accounts} />
      <CategorySelect value={draft.category_id} onChange={set("category_id")} categories={categories} />
      <input className="field field-sm col-span-2" placeholder="Concepto" value={draft.counterparty} onChange={(e) => set("counterparty")(e.target.value)} aria-label="Concepto" />
      <input className="field field-sm" placeholder="Nota" value={draft.note} onChange={(e) => set("note")(e.target.value)} aria-label="Nota" />
      <button type="submit" className="btn btn-primary" disabled={busy}>{submitLabel}</button>
      {onCancel && <button className="btn" type="button" onClick={onCancel}>Cancelar</button>}
    </form>
  );
}

export function emptyDraft(defaults = {}) {
  return { date: "", amount: "", account_id: "", category_id: null, counterparty: "", note: "", ...defaults };
}

export function draftFromEntry(e) {
  return { date: e.date, amount: centsToText(e.amount_cents), account_id: e.account_id, category_id: e.category_id, counterparty: e.counterparty, note: e.note };
}

/** One entry: read-only row that switches to the inline editor. */
export function EntryRow({ entry, accounts, categories, symbol, onSave, onDelete, onSplit, onTags, onDocuments, onRepeat, onReceivablesChanged, detail, busy, picked, onPick }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => draftFromEntry(entry));
  const [base, setBase] = useState(null);   // the entry as it was when editing began: only fields the user changed are saved
  const start = () => { const from = draftFromEntry(entry); setBase(from); setDraft(from); setEditing(true); };
  const changed = editing && base ? changedFields(base, draft) : {};
  // The entry reloaded under the editor (an agent changed it): untouched fields follow it, typed ones stay.
  const entryKey = JSON.stringify(draftFromEntry(entry));
  useEffect(() => {
    if (!editing || !base) return;
    const next = draftFromEntry(entry);
    if (JSON.stringify(next) === JSON.stringify(base)) return;
    setDraft((d) => rebaseForm(base, next, d));
    setBase(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryKey]);
  useCopilotContext(() => ({ editors: editing ? [{ kind: "entry-form", object_id: entry.id, dirty: Object.keys(changed).length > 0, fields: draft, changed }] : [] }));
  const save = async () => {
    if (!Object.keys(changed).length) { setEditing(false); return; }
    const ok = await onSave(entry.id, changed);
    if (ok) setEditing(false);
  };
  if (editing) {
    if (detail) return <EntryForm draft={draft} setDraft={setDraft} accounts={accounts} categories={categories}
      onSubmit={save} onCancel={() => setEditing(false)} submitLabel="Guardar" busy={busy} autoFocus />;
    return (
      <tr>
        <EntryFields draft={draft} setDraft={setDraft} accounts={accounts} categories={categories} onSubmit={save} onCancel={() => setEditing(false)} submitLabel="Guardar" busy={busy} autoFocus />
      </tr>
    );
  }
  const isTransfer = !!entry.transfer_id;
  const en = familyLanguage() === "en";
  const actions = (<div className="flex flex-wrap items-center gap-1">
        {onRepeat && !isTransfer && <button type="button" className="btn btn-sm" onClick={() => onRepeat(entry)}>Crear parecido</button>}
        {onDocuments && <button type="button" className="btn btn-sm" onClick={() => onDocuments(entry)}>Vincular documento</button>}
        {onTags && !isTransfer && <button type="button" className="btn btn-sm mr-1" onClick={() => onTags(entry)}>Etiquetas</button>}
        {onSplit && entry.amount_cents < 0 && !isTransfer && <button type="button" className="btn btn-sm mr-1" onClick={() => onSplit(entry)} title="Repartir este gasto con otras personas">Repartir</button>}
        <button type="button" className="btn btn-sm" onClick={start} disabled={isTransfer} title={isTransfer ? "Los traspasos se borran y se vuelven a crear" : "Editar"}>Editar</button>
      </div>
  );
  const remove = (<button type="button" className="btn btn-danger btn-sm" onClick={() => onDelete(entry)}>Borrar</button>);
  const docs = (entry.docs || []).map((doc) =>
    <FamilyAnchor key={doc.ref} uri={doc.ref} className="chip chip-income">{doc.label || "Documento"}</FamilyAnchor>);
  // With the focus on the row (or on one of its buttons): Delete asks to remove it; Enter on the row itself edits it.
  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input, textarea, select")) return;
    if (e.key === "Delete") { e.preventDefault(); onDelete(entry); }
    else if (e.key === "Enter" && e.target === e.currentTarget && !isTransfer) { e.preventDefault(); start(); }
  };
  if (detail) return (
    <article tabIndex={-1} onKeyDown={onKey} {...addressTarget(entry.id)} className="panel min-w-0 space-y-4 [overflow-wrap:anywhere]">
      <div data-hoard-thing={`hoard://ledger/tx/${entry.id}`} data-hoard-type="expense" data-hoard-title={entry.counterparty || "Movimiento"} className="flex flex-wrap items-baseline justify-between gap-2">
        <FamilyLinks as="h2" key={entry.counterparty} className="text-xl font-semibold">{entry.counterparty || (isTransfer ? "Traspaso" : "Movimiento")}</FamilyLinks>
        <strong className={entry.amount_cents < 0 ? "num expense" : "num income"}>{formatCents(entry.amount_cents, symbol)}</strong>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        <dt className="help">Fecha</dt><dd>{dateLabel(entry.date)}</dd>
        <dt className="help">Cuenta</dt><dd>{entry.account_name}</dd>
        {entry.category_name && <><dt className="help">Categoría</dt><dd>{entry.category_name}</dd></>}
        {entry.note && <><dt className="help">Nota</dt><FamilyLinks as="dd" key={entry.note}>{entry.note}</FamilyLinks></>}
        {entry.imports?.length > 0 && <>
          <dt className="help">{en ? "Statement" : "Extracto"}</dt>
          <dd><ul className="space-y-1">
            {entry.imports.map((batch) => <li key={batch.id}>
              <a className="btn-link font-semibold" href={batch.path}>{batch.filename || (en ? "Pasted statement" : "Extracto pegado")}</a>
            </li>)}
          </ul></dd>
        </>}
        {entry.receivables?.length > 0 && <>
          <dt className="help">{entry.receivables.length > 1 ? (en ? "Invoices" : "Facturas") : (en ? "Invoice" : "Factura")}</dt>
          <dd>
            <ul className="space-y-1">
              {entry.receivables.map((bill) => <li key={bill.id} className="flex flex-wrap items-baseline gap-x-3">
                <a className="btn-link font-semibold text-left" href={bill.path}>{bill.client}{bill.reference && ` · ${bill.reference}`}</a>
                {bill.amount && <span className="num">{bill.amount}</span>}
              </li>)}
            </ul>
          </dd>
        </>}
      </dl>
      {entry.tags?.length > 0 && <ul className="flex flex-wrap gap-1" aria-label="Etiquetas guardadas">
        {entry.tags.map((tag, index) => <li className="chip" key={index}>{tag}</li>)}
      </ul>}
      {docs.length > 0 && <div className="flex flex-wrap gap-2">{docs}</div>}
      {actions}
      {onReceivablesChanged && <IncomeAllocation entry={entry} onChanged={onReceivablesChanged} />}
      {entry.amount_cents < 0 && !isTransfer && entry.counterparty && <ChargeExplanation key={entry.id} txId={entry.id} />}
      {entry.amount_cents < 0 && !isTransfer && <PurchaseReconciliation entryId={entry.id} />}
      <MovementDataset entryId={entry.id} />
      {!isTransfer && <FamilyRelated txId={entry.id} version={entry.updated_at} privateItem={!entry.family_related} />}
      <div>{remove}</div>
    </article>
  );
  return (
    <tr data-hoard-thing={`hoard://ledger/tx/${entry.id}`} data-hoard-type="expense" data-hoard-title={entry.counterparty || "Movimiento"} data-entry={entry.id} tabIndex={0} onKeyDown={onKey}>
      <td className="num whitespace-nowrap">{onPick && <input type="checkbox" className="mr-2" checked={!!picked} onChange={() => onPick(entry.id)} aria-label={`Elegir ${entry.counterparty || "movimiento"} del ${dateLabel(entry.date)}`} />}{dateLabel(entry.date)}</td>
      <td className={`num whitespace-nowrap font-semibold ${entry.amount_cents < 0 ? "expense" : "income"}`}>{formatCents(entry.amount_cents, symbol)}</td>
      <td>{entry.account_name}</td>
      <td>{isTransfer ? <span className="chip">Traspaso</span> : entry.category_name || <span className="help">—</span>}</td>
      <td><div className="truncate" title={entry.counterparty}><a className="btn-link" href={"#/movimientos?tx=" + encodeURIComponent(entry.id)}>{entry.counterparty || "(sin concepto)"}</a>
        {entry.source !== "manual" && <span className="chip ml-2">{entry.source === "agent" ? "asistente" : entry.source === "mail" ? "correo" : "importado"}</span>}
        {docs}</div>
        {entry.tags?.length > 0 && <div className="mt-1 flex flex-wrap gap-1" aria-label="Etiquetas guardadas">
          {entry.tags.map((tag, index) => <span key={index} className="chip max-w-full break-words whitespace-normal">{tag}</span>)}
        </div>}
      </td>
      {hasFamilyUri(entry.note)
        ? <FamilyLinks as="td" key={entry.note} className="hidden lg:table-cell" style={{ overflowWrap: "anywhere" }}>{entry.note}</FamilyLinks>
        : <td className="hidden truncate lg:table-cell" title={entry.note} translate="no">{entry.note}</td>}
      <td>{actions}<div className="mt-1">{remove}</div></td>
    </tr>
  );
}
