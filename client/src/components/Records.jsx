import React, { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../context.js";
import { changedFields, rebaseForm } from "../copilot-context.js";
import { useCopilotContext } from "../copilot-hooks.js";
import { onScreen } from "./Gestures.jsx";
import { Icon16, Menu, MenuButton } from "./kit.jsx";
import { ProposalAt, ProposalBar } from "./ProposalMarks.jsx";
import { Datum } from "./ui.jsx";

export const phone = () => window.matchMedia("(max-width: 760px)").matches;

/** The record open beside the list, kept in the address: #/cuentas?account=<id>. */
export function useSelected(param) {
  const { setPane } = useApp();
  const read = () => new URLSearchParams(window.location.hash.split("?")[1] || "").get(param) || "";
  const [id, setId] = useState(read);
  const [arrived, setArrived] = useState(read);         // opened by its address and not from the list
  useEffect(() => {
    const onHash = () => { const next = read(); if (next) { setId(next); setArrived(next); } };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [param]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (arrived && phone()) setPane("inspector"); }, [arrived, setPane]);
  const choose = useCallback((next, { look = true } = {}) => {
    setId(next); setArrived("");
    const [path, query = ""] = window.location.hash.split("?");
    const params = new URLSearchParams(query);
    if (next) params.set(param, next); else params.delete(param);
    window.history.replaceState(window.history.state, "", `${path || "#/"}${params.size ? `?${params}` : ""}`);
    if (next && look && phone()) setPane("inspector");
    if (!next) setPane("");
  }, [param, setPane]);
  return [id, choose];
}

/** A list of records: arrows, Space for the quick look, right button, Enter to the fields beside it. */
export function Records({ label, rows, columns, id, onChoose, kind, type = kind, titleOf, menu, groupOf, sort, onSort, onDelete, dim }) {
  const body = useRef(null);
  const [open, setOpen] = useState(null);
  const uriOf = (r) => `hoard://ledger/${kind}/${r.id}`;
  useEffect(() => {
    if (!kind) return undefined;
    const byUri = (uri) => rows.find((r) => uriOf(r) === uri);
    onScreen.itemsFor = (things) => (things.length === 1 && menu ? menu(byUri(things[0].uri)) || [] : []);
    onScreen.pick = (uri) => { const r = byUri(uri); if (r) onChoose(r.id, { look: false }); };
    return () => { onScreen.itemsFor = () => []; onScreen.pick = null; };
  }); // the menu reads what the page knows now
  const onKey = (event) => {
    if (event.target.closest("input, select, textarea, button, a")) return;
    const at = rows.findIndex((r) => r.id === id);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      const r = rows[Math.max(0, Math.min(rows.length - 1, to))];
      if (!r) return;
      onChoose(r.id, { look: false });
      requestAnimationFrame(() => { const node = body.current?.querySelector(`tr[data-key="${CSS.escape(r.id)}"]`); node?.focus(); node?.scrollIntoView({ block: "nearest" }); });
    } else if (event.key === "Enter" && at >= 0) { event.preventDefault(); if (phone()) onChoose(id); else document.querySelector("[data-first-field]")?.focus(); }
    else if (event.key === "Delete" && onDelete && at >= 0) { event.preventDefault(); onDelete(rows[at]); }
  };
  let group = null;
  return (
    <>
      <table className="h-tabla k-tabla" aria-label={label}>
        <thead><tr>{columns.map((c) => (
          <th key={c.key} className={c.cls || ""} style={{ width: phone() ? c.narrow : c.width }} aria-sort={sort?.key === c.key ? (sort.order === "desc" ? "descending" : "ascending") : undefined}>
            {onSort && c.name ? <button type="button" onClick={() => onSort(c.key)}>{c.name}{sort?.key === c.key ? (sort.order === "desc" ? " ↓" : " ↑") : ""}</button> : c.name}</th>))}</tr></thead>
        <tbody ref={body} onKeyDown={onKey}>
          {rows.map((r, i) => {
            const heading = groupOf?.(r);
            const starts = heading !== undefined && heading !== group;
            group = heading;
            return (
              <React.Fragment key={r.id}>
                {starts && <tr className="k-grupo-tr"><td colSpan={columns.filter((c) => !phone() || !/k-dk/.test(c.cls || "")).length}>{heading}</td></tr>}
                <tr data-key={r.id} id={`ledger-record-${r.id}`} aria-selected={r.id === id} tabIndex={r.id === id || (i === 0 && !rows.some((x) => x.id === id)) ? 0 : -1}
                  data-hoard-thing={kind ? uriOf(r) : undefined} data-hoard-type={type} data-hoard-title={titleOf(r)} style={dim?.(r) ? { opacity: 0.6 } : undefined}
                  onClick={(e) => { if (!e.target.closest("button, input, select, a")) onChoose(r.id); }}
                  onContextMenu={menu ? (e) => { e.preventDefault(); onChoose(r.id, { look: false }); setOpen({ at: { x: e.clientX, y: e.clientY }, row: r }); } : undefined}>
                  {columns.map((c) => <td key={c.key} className={c.cls || ""} translate={c.own ? "no" : undefined}>{c.cell(r)}</td>)}
                </tr>
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
      {open && <Menu at={open.at} items={menu(open.row)} label="Acciones" onClose={() => setOpen(null)} />}
    </>
  );
}

// What is half written in each record, kept while the window is open: moving through the list loses nothing.
const halfWritten = new Map();

function Control({ field, value, set, form }) {
  const { type = "text", options, label, key, readOnly, first, ...rest } = field;
  const common = { value: value ?? "", onChange: (e) => set(e.target.value), "data-first-field": first || undefined, disabled: typeof readOnly === "function" ? readOnly(form) : readOnly, ...rest };
  if (type === "select") return <select className="h-sel" {...common}>{(typeof options === "function" ? options(form) : options).map(([v, text, own]) => <option key={v} value={v} translate={own ? "no" : undefined}>{text}</option>)}</select>;
  if (type === "textarea") return <textarea className="h-campo" rows={2} {...common} />;
  if (type === "check") return <input type="checkbox" className="h-int" role="switch" checked={!!value} onChange={(e) => set(e.target.checked)} />;
  if (type === "amount") return <input className="h-campo num" inputMode="decimal" {...common} />;
  return <input type={type} className={type === "color" ? "h-campo k-color" : "h-campo"} {...common} />;
}

/** The fields of a record, edited in place: only what the user changed is sent, and what an assistant writes meanwhile stays. */
export function RecordForm({ id, initial, fields, onSave, onCancel, editor, busy, submit = "Guardar", proposals, title, items, onClose, children, foot }) {
  const { pane } = useApp();
  const slot = `${editor.kind}/${id || "new"}`;
  const [form, setForm] = useState(() => ({ ...initial, ...halfWritten.get(slot) }));
  const base = useRef(initial);
  const key = JSON.stringify(initial);
  useEffect(() => {
    const previous = base.current;
    base.current = initial;
    setForm((f) => rebaseForm(previous, initial, f));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const changes = changedFields(base.current, form);
  const dirty = Object.keys(changes).length > 0;
  if (dirty) halfWritten.set(slot, changes); else halfWritten.delete(slot);
  useCopilotContext(() => ({ editors: dirty || !id ? [{ ...editor, object_id: id || null, dirty, fields: form, ...(id ? { changed: changes } : {}) }] : [] }));
  const send = async (event) => {
    event?.preventDefault();
    if (id && !dirty) return;
    if (await onSave(id ? changes : form, form)) { halfWritten.delete(slot); if (!id) setForm(initial); }
  };
  const lines = fields.filter((f) => f && (!f.when || f.when(form))).map((f) => (
    <React.Fragment key={f.key}>
      <Datum label={f.label} tall={f.type === "textarea"}><Control field={f} value={form[f.key]} form={form} set={(v) => setForm((old) => ({ ...old, [f.key]: v, ...(f.also?.(v, old) || {}) }))} /></Datum>
      {f.help && <span className="k-ayuda">{f.help}</span>}
      {proposals && <ProposalAt store={proposals} path={f.place || f.key} />}
    </React.Fragment>
  ));
  if (!id) return <form className="k-apila" onSubmit={send}>{lines}{children}<div className="h-pie"><button type="button" className="h-btn" onClick={onCancel}>Cancelar</button><button type="submit" className="h-btn h-btn-1" disabled={busy}>{submit}</button></div></form>;
  return (
    <form style={{ display: "contents" }} onSubmit={send} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); send(); } }}>
      <div className="k-insp-cab"><h2 translate="no">{title}</h2>
        {items && <MenuButton items={items} label="Más acciones" />}
        {pane !== "inspector" && onClose && <button type="button" className="h-btn h-btn-0 h-btn-i" aria-label="Cerrar el detalle" title="Cerrar" onClick={onClose}><Icon16 n="x" /></button>}</div>
      <div className="h-rueda"><div className="k-insp"><ProposalBar store={proposals} /><div>{lines}</div>{children}</div></div>
      {(dirty || foot) && <div className="k-pie">{dirty ? <><span className="h-crece" /><button type="button" className="h-btn h-btn-0" onClick={() => setForm(base.current)}>Descartar</button><button type="submit" className="h-btn h-btn-1" disabled={busy}>Guardar</button></> : foot}</div>}
    </form>
  );
}

/** Beside the list, when the address names a record that is not there any more. */
export function Missing({ onClose }) {
  return <div className="h-vacio" role="status"><b>Este elemento ya no está</b><button type="button" className="h-btn" onClick={onClose}>Ver la lista</button></div>;
}

export async function copyAddress(uri, notify) {
  try { await navigator.clipboard.writeText(uri); notify({ kind: "ok", text: "Dirección copiada." }); } catch { notify({ kind: "error", text: "No se pudo copiar." }); }
}
