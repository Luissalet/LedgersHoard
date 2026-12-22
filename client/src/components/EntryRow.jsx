import React from "react";
import { centsToText, parseAmount } from "../format.js";

export const CategorySelect = ({ value, onChange, categories, ...rest }) => (
  <select className="h-sel" value={value || ""} onChange={(e) => onChange(e.target.value || null)} aria-label="Categoría" {...rest}>
    <option value="">Sin categoría</option>
    <optgroup label="Gastos">
      {categories.filter((c) => c.kind === "expense" && (!c.archived || c.id === value)).map((c) => <option key={c.id} value={c.id} translate="no">{c.name}</option>)}
    </optgroup>
    <optgroup label="Ingresos">
      {categories.filter((c) => c.kind === "income" && (!c.archived || c.id === value)).map((c) => <option key={c.id} value={c.id} translate="no">{c.name}</option>)}
    </optgroup>
  </select>
);

export const AccountSelect = ({ value, onChange, accounts, ...rest }) => (
  <select className="h-sel" value={value || ""} onChange={(e) => onChange(e.target.value)} aria-label="Cuenta" {...rest}>
    {!value && <option value="">Cuenta…</option>}
    {accounts.filter((a) => !a.archived || a.id === value).map((a) => <option key={a.id} value={a.id} translate="no">{a.name}</option>)}
  </select>
);

/** The sign the user means: the one typed, or the one of the button beside the amount. */
export const signedText = (draft) => {
  const text = draft.amount.trim();
  const cents = parseAmount(text);
  if (cents === null || /^[+−-]/.test(text)) return text;
  return centsToText(draft.income ? Math.abs(cents) : -Math.abs(cents));
};

export function AmountField({ draft, setDraft, onKeyDown, autoFocus }) {
  return (
    <span className="k-signo">
      <button type="button" className="h-btn h-btn-i" aria-pressed={!!draft.income} aria-label={draft.income ? "Es un ingreso; cambiar a gasto" : "Es un gasto; cambiar a ingreso"} title={draft.income ? "Ingreso" : "Gasto"}
        onClick={() => setDraft((d) => ({ ...d, income: !d.income }))}>{draft.income ? "+" : "−"}</button>
      <input className="h-campo num" inputMode="decimal" placeholder="12,50" value={draft.amount} onChange={(e) => { const amount = e.target.value; setDraft((d) => ({ ...d, amount, income: /^\s*[-−]/.test(amount) ? false : /^\s*\+/.test(amount) ? true : d.income })); }}
        onKeyDown={onKeyDown} aria-label="Importe" autoFocus={autoFocus} required />
    </span>
  );
}

const setter = (setDraft, categories) => (k) => (v) => setDraft((d) => ({ ...d, [k]: v,
  ...(k === "category_id" && v ? { income: categories.find((c) => c.id === v)?.kind === "income" } : {}) }));

/** The row that writes one more movement, at the head of the list. */
export function NewEntryRow({ draft, setDraft, accounts, categories, onSubmit, onClose, busy }) {
  const set = setter(setDraft, categories);
  const onKey = (e) => {
    if (e.key === "Enter") { e.preventDefault(); onSubmit(); }
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };
  return (
    <tr className="k-nuevo">
      <td><input type="date" className="h-campo" value={draft.date} onChange={(e) => set("date")(e.target.value)} onKeyDown={onKey} aria-label="Fecha" /></td>
      <td><span className="k-fila-c" style={{ flexWrap: "nowrap" }}><input className="h-campo" placeholder="Concepto" value={draft.counterparty} onChange={(e) => set("counterparty")(e.target.value)} onKeyDown={onKey} aria-label="Concepto" data-nuevo autoFocus />
        <input className="h-campo" placeholder="Nota" value={draft.note} onChange={(e) => set("note")(e.target.value)} onKeyDown={onKey} aria-label="Nota" /></span></td>
      <td><CategorySelect value={draft.category_id} onChange={set("category_id")} categories={categories} /></td>
      <td><AccountSelect value={draft.account_id} onChange={set("account_id")} accounts={accounts} /></td>
      <td><span className="k-fila-c" style={{ flexWrap: "nowrap" }}><AmountField draft={draft} setDraft={setDraft} onKeyDown={onKey} />
        <button type="button" className="h-btn" onClick={onSubmit} disabled={busy}>Añadir</button></span></td>
    </tr>
  );
}

/** The same, stacked, for a narrow screen. */
export function EntryForm({ draft, setDraft, accounts, categories, onSubmit, onCancel, busy }) {
  const set = setter(setDraft, categories);
  return (
    <form className="k-apila" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <label className="h-dato"><span>Importe</span><AmountField draft={draft} setDraft={setDraft} autoFocus /></label>
      <label className="h-dato"><span>Concepto</span><input className="h-campo" value={draft.counterparty} onChange={(e) => set("counterparty")(e.target.value)} /></label>
      <label className="h-dato"><span>Categoría</span><CategorySelect value={draft.category_id} onChange={set("category_id")} categories={categories} /></label>
      <label className="h-dato"><span>Fecha</span><input type="date" className="h-campo" value={draft.date} onChange={(e) => set("date")(e.target.value)} required /></label>
      <label className="h-dato"><span>Cuenta</span><AccountSelect value={draft.account_id} onChange={set("account_id")} accounts={accounts} /></label>
      <label className="h-dato"><span>Nota</span><input className="h-campo" value={draft.note} onChange={(e) => set("note")(e.target.value)} /></label>
      <div className="h-pie"><button className="h-btn" type="button" onClick={onCancel}>Cancelar</button><button type="submit" className="h-btn h-btn-1" disabled={busy}>Añadir</button></div>
    </form>
  );
}

export function emptyDraft(defaults = {}) {
  return { date: "", amount: "", account_id: "", category_id: null, counterparty: "", note: "", income: false, ...defaults };
}

export function draftFromEntry(e) {
  return { date: e.date, amount: centsToText(e.amount_cents), account_id: e.account_id, category_id: e.category_id, counterparty: e.counterparty, note: e.note };
}
