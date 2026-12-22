import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { changedFields } from "../copilot-context.js";
import { useCopilotContext } from "../copilot-hooks.js";
import { addMonths, centsToText, formatCents, monthLabel, thisMonth } from "../format.js";
import FamilyLinks from "./FamilyLinks.jsx";
import { AccountSelect } from "./EntryRow.jsx";
import { Icon16, MenuButton } from "./kit.jsx";
import { ProposalBar, ProposalList } from "./ProposalMarks.jsx";
import { copyAddress } from "./Records.jsx";
import { Datum } from "./ui.jsx";

const CADENCE = { once: "Una vez", monthly: "Cada mes", quarterly: "Cada tres meses" };
const formOf = (l) => ({ label: l.label, amount: centsToText(l.amount_cents), account_id: l.account_id, start_month: l.start_month, end_month: l.end_month || "", cadence: l.cadence });

/** A what-if beside the line: what would come in or go out, written and changed in place. */
export default function ScenarioPanel({ scenario, proposals, act, busy, onClose, onRemoved }) {
  const { accounts, settings, notify } = useApp();
  const symbol = settings?.currency_symbol || "€";
  const blank = { label: "", amount: "", account_id: accounts.find((a) => !a.archived)?.id || "", start_month: addMonths(thisMonth(), 1), end_month: "", cadence: "once" };
  const [name, setName] = useState(scenario.name);
  const [line, setLine] = useState(blank);
  const [editing, setEditing] = useState(null);      // the line as it was when editing began: only what changed is saved
  const [seen, setSeen] = useState([]);
  useEffect(() => setName(scenario.name), [scenario.name]);
  useEffect(() => { api.recurring(thisMonth()).then((r) => setSeen(r.candidates)).catch(() => {}); }, []);
  const set = (k) => (e) => setLine((l) => ({ ...l, [k]: e.target.value }));
  useCopilotContext(() => ({ editors: editing || line.label || line.amount ? [{ kind: "scenario-line-form", object_id: editing?.id || null, scenario_id: scenario.id, dirty: true, fields: line }] : [] }));
  const reset = () => { setLine(blank); setEditing(null); };
  const save = async (event) => {
    event.preventDefault();
    const data = { ...line, end_month: line.cadence !== "once" && line.end_month ? line.end_month : null };
    const base = editing && { ...formOf(editing), end_month: editing.end_month || null };
    if (await act(() => (editing ? api.scenarios.updateLine(scenario.id, editing.id, changedFields(base, data)) : api.scenarios.addLine(scenario.id, data)), editing ? "Supuesto guardado." : "Supuesto añadido.")) reset();
  };
  const fill = (c) => {
    const step = c.frequency === "quarterly" ? 3 : 1;
    let next = addMonths(c.last_date.slice(0, 7), step);
    while (next < addMonths(thisMonth(), 1)) next = addMonths(next, step);
    setEditing(null);
    setLine({ label: c.counterparty, amount: centsToText(-c.latest_amount_cents), account_id: accounts.find((a) => a.name === c.account)?.id || blank.account_id, start_month: next, end_month: "", cadence: c.frequency });
  };
  const unit = (id) => { const c = accounts.find((a) => a.id === id)?.currency || "EUR"; return c === "EUR" ? symbol : c; };
  const remove = async () => { if (await act(() => api.scenarios.remove(scenario.id), "Escenario borrado.")) onRemoved(); };
  return (
    <>
      <div className="k-insp-cab">
        <input className="h-campo h-crece" value={name} maxLength={100} aria-label="Nombre del escenario" onChange={(e) => setName(e.target.value)} onBlur={() => { if (name.trim() && name.trim() !== scenario.name) act(() => api.scenarios.update(scenario.id, { name: name.trim() }), "Escenario guardado."); else setName(scenario.name); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
        <MenuButton label="Más acciones" items={[{ label: "Copiar dirección", icon: "copiar", run: () => copyAddress(`hoard://ledger/scenario/${scenario.id}`, notify) }, null, { label: "Borrar", icon: "papelera", danger: true, run: remove }]} />
        <button type="button" className="h-btn h-btn-0 h-btn-i k-no-m" aria-label="Quitar el escenario" title="Quitar el escenario" onClick={onClose}><Icon16 n="x" /></button>
      </div>
      <div className="h-rueda"><div className="k-insp">
        <ProposalBar store={proposals} /><ProposalList store={proposals} />
        {scenario.lines.length > 0 && <ul>{scenario.lines.map((l) => (
          <li key={l.id} id={`ledger-record-${l.id}`} className="k-con-menu">
            <button type="button" className="h-fila k-supuesto" aria-pressed={editing?.id === l.id} onClick={() => { setEditing(l); setLine(formOf(l)); }}>
              <span className="h-crece"><FamilyLinks as="span" key={l.label} translate="no">{l.label}</FamilyLinks><span className="k-t-doble">{CADENCE[l.cadence]}, desde {monthLabel(l.start_month)}{l.end_month ? ` hasta ${monthLabel(l.end_month)}` : ""}</span></span>
              <span className={`num ${l.amount_cents > 0 ? "income" : ""}`}>{formatCents(l.amount_cents, unit(l.account_id))}</span></button>
            <button type="button" className="h-btn h-btn-0 h-btn-i" aria-label={`Quitar ${l.label}`} title="Quitar" disabled={busy} onClick={() => act(() => api.scenarios.removeLine(scenario.id, l.id), "Supuesto quitado.")}><Icon16 n="x" size={13} /></button>
          </li>))}</ul>}
        <form className="k-parte" onSubmit={save}>
          <header><h3>{editing ? "Cambiar" : "Y si…"}</h3>{seen.length > 0 && !editing && <MenuButton className="h-btn h-btn-0 h-btn-s" label="De lo que se repite" items={seen.slice(0, 12).map((c) => ({ label: `${c.counterparty}, ${formatCents(c.latest_amount_cents, c.currency === "EUR" ? symbol : c.currency)}`, icon: "girar", run: () => fill(c) }))}>De lo que se repite</MenuButton>}</header>
          <Datum label="Qué"><input className="h-campo" required maxLength={120} value={line.label} onChange={set("label")} placeholder="Curso de italiano" /></Datum>
          <Datum label="Importe"><input className="h-campo num" required inputMode="decimal" value={line.amount} onChange={set("amount")} placeholder="-96,00" /></Datum>
          <Datum label="Cuenta"><AccountSelect value={line.account_id} onChange={(v) => setLine((l) => ({ ...l, account_id: v }))} accounts={accounts} /></Datum>
          <Datum label="Cuándo"><select className="h-sel" value={line.cadence} onChange={set("cadence")}>{Object.entries(CADENCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Datum>
          <Datum label="Desde"><input className="h-campo" type="month" required value={line.start_month} onChange={set("start_month")} /></Datum>
          {line.cadence !== "once" && <Datum label="Hasta"><input className="h-campo" type="month" value={line.end_month} onChange={set("end_month")} /></Datum>}
          <div className="k-fila-c k-fin-c mt-2">{editing && <button className="h-btn h-btn-0" type="button" onClick={reset}>Cancelar</button>}<button className="h-btn" type="submit" disabled={busy}>{editing ? "Guardar" : "Añadir"}</button></div>
        </form>
      </div></div>
    </>
  );
}
