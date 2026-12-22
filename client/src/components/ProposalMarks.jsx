import React, { useEffect, useRef, useState } from "react";
import { useApp } from "../context.js";
import { onTurnEnd } from "../copilot-context.js";
import { dateLabel, formatCents, monthLabel } from "../format.js";
import { Modal } from "./ui.jsx";

const WAITING = new Set(["pending", "stale"]);
const placed = (c) => c.op !== "call";
const WORDS = { active: "Activa", trial: "Prueba", cancelled: "Cancelada", paused: "Pausada", pending: "Pendiente", paid: "Cobrado", monthly: "Cada mes", yearly: "Cada año", weekly: "Cada semana", quarterly: "Cada tres meses", once: "Una vez", expense: "Gasto", income: "Ingreso" };
const NEW = { tx: "Movimiento nuevo", category: "Categoría nueva", account: "Cuenta nueva", subscription: "Suscripción nueva", receivable: "Cobro nuevo", scenario: "Escenario nuevo" };
const isNew = (c) => c.op === "insert" && !c.path;
// An agent that says nothing leaves the name of its tool as the request: that is not for a person.
const said = (p) => p.summary || (/^[a-z]+( [a-z]+)+$/.test(p.request || "") ? "" : p.request);
const STALE = { changed: "Ha cambiado desde que se propuso.", gone: "Ese sitio ya no está.", missing: "Ese sitio ya no está." };

/** How a proposed value reads: «12,50 €», «19/12/2026», «Supermercado». */
export function describeValue(value, change, unit = "€") {
  const field = String(change?.path || "").split("/").pop();
  if (value === null || value === undefined || value === "") return "Nada";
  if (Array.isArray(value)) return value.map((v) => (typeof v === "object" ? v.title || v.id : v)).join(", ") || "Nada";
  if (typeof value === "object") return [value.counterparty || value.label || value.title || value.name || value.merchant || value.client, value.amount === undefined || value.amount === null ? "" : formatCents(Math.round(value.amount * 100), unit), value.date ? dateLabel(value.date) : value.start_month ? monthLabel(value.start_month) : ""].filter(Boolean).join(", ");
  if ((field === "amount" || field === "budget") && typeof value === "number") return formatCents(Math.round(value * 100), unit);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dateLabel(value);
  if (/^\d{4}-\d{2}$/.test(value)) return monthLabel(value);
  if (typeof value === "boolean") return value ? "Sí" : "No";
  return WORDS[value] || String(value);
}

// The proposals of one address: what waits over each place, decided where it is read.
export function useProposals(uri) {
  const [store, setStore] = useState(null);
  const [, repaint] = useState(0);
  useEffect(() => {
    let off = () => {};
    let alive = true;
    setStore(null);
    if (!uri) return undefined;
    const start = (tries = 40) => {
      if (!alive) return;
      const lib = window.hoardProposals;
      if (!lib) { if (tries) setTimeout(() => start(tries - 1), 100); return; }
      const mine = lib.store(uri);
      setStore(mine);
      off = mine.subscribe(() => repaint((n) => n + 1));
    };
    start();
    const done = (event) => { if (event.detail?.uri === uri) onTurnEnd(); };
    document.addEventListener("hoard-proposal-applied", done);
    return () => { alive = false; off(); document.removeEventListener("hoard-proposal-applied", done); };
  }, [uri]);
  return store;
}

function Buttons({ store, change }) {
  if (change.status === "kept" || change.status === "discarded") return (
    <span className="k-dec"><span className="k-t3">{change.status === "kept" ? "Aplicado" : "Descartado"}</span>
      {change.undoable && <button type="button" className="h-btn h-btn-0 h-btn-s" disabled={store.busy} onClick={() => store.undo(change.id)}>Deshacer</button>}</span>
  );
  return (
    <span className="k-dec">
      <button type="button" className="h-btn h-btn-s" disabled={store.busy || change.status === "stale"} onClick={() => store.decide({ keep: [change.id] })}>Aplicar <kbd className="h-tecl">A</kbd></button>
      <button type="button" className="h-btn h-btn-0 h-btn-s" disabled={store.busy} onClick={() => store.decide({ discard: [change.id] })}>Descartar <kbd className="h-tecl">X</kbd></button>
    </span>
  );
}

function Mark({ store, change, label }) {
  const { settings } = useApp();
  const unit = settings?.currency_symbol || "€";
  const ref = useRef(null);
  const here = store.current === change.id;
  useEffect(() => { if (here) ref.current?.scrollIntoView({ block: "nearest" }); }, [here]);
  const quote = change.anchor?.quote;
  const before = quote !== undefined && quote !== null ? quote : change.before;
  return (
    <div ref={ref} className={`k-prop ${here ? "k-aqui" : ""}`} onClick={() => store.select(change.id, { quiet: true })}>
      {label && <b>{label}</b>}
      <p>{change.op !== "insert" && before !== "" && <del>{describeValue(before, change, unit)}</del>}{change.op !== "delete" ? <ins>{describeValue(change.after, change, unit)}</ins> : <span className="k-t2">Se borra</span>}</p>
      {change.status === "stale" && <p className="k-t3">{STALE[change.stale_reason] || STALE.changed}</p>}
      {change.reason && <p className="k-t2" translate="no">{change.reason}</p>}
      <Buttons store={store} change={change} />
    </div>
  );
}

const shown = (store, c) => WAITING.has(c.status) || (store.proposalOf(c.id)?.fresh && c.decided_at);

/** The changes over one field, right under it. */
export function ProposalAt({ store, path }) {
  return (store?.changes || []).filter((c) => placed(c) && c.path === path && shown(store, c)).map((c) => <Mark key={c.id} store={store} change={c} />);
}

/** Every change of an address whose page has no place for each field: named, one under another. */
export function ProposalList({ store }) {
  return (store?.changes || []).filter((c) => c.path && placed(c) && shown(store, c)).map((c) => <Mark key={c.id} store={store} change={c} label={c.label} />);
}

/** Who proposes, how many are left and the decisions over all of them; also what has no field of its own: calls, the whole thing. */
export function ProposalBar({ store }) {
  if (!store) return null;
  return store.proposals.map((p) => {
    const left = p.counts.pending;
    const loose = p.changes.filter((c) => (c.op === "call" || !c.path) && shown(store, c));
    if (!left && !p.fresh && !p.counts.stale) return null;
    return (
      <section key={p.id} className="k-prop-bar" aria-label="Propuesta del asistente">
        <div className="k-fila-c"><b className="h-crece k-corta">Propuesta de {p.agent || "un asistente"}</b><span className={left ? "h-ins h-ins-on" : "h-ins"}>{left ? `${left} por decidir` : "Decidida"}</span></div>
        {said(p) && <p translate="no">{said(p)}</p>}
        {loose.map((c) => (c.op === "call" ? <div key={c.id} className="k-prop"><b>{c.label}</b><Buttons store={store} change={c} /></div> : <Mark key={c.id} store={store} change={c} label={isNew(c) ? NEW[(p.uri || store.uri || "").split("/")[3]] : ""} />))}
        {store.error && <p className="h-error" role="alert">{store.error === "offline" ? "Ledger no responde." : store.error}</p>}
        <div className="k-fila-c k-fin-c">
          {left > 1 && <><button type="button" className="h-btn h-btn-0 h-btn-s" disabled={store.busy} onClick={() => store.act([[`/${p.id}/decide`, { discard: "all" }, p.id]])}>Descartar todo</button>
            <button type="button" className="h-btn h-btn-s" disabled={store.busy} onClick={() => store.act([[`/${p.id}/decide`, { keep: "all" }, p.id]])}>Aplicar todo</button></>}
          {!left && p.counts.kept + p.counts.discarded > 1 && <button type="button" className="h-btn h-btn-0 h-btn-s" disabled={store.busy} onClick={() => store.act([[`/${p.id}/undo`, {}, p.id]])}>Deshacer</button>}
        </div>
      </section>
    );
  });
}

/** What waits in the whole ledger: also what an agent wants to create, which has no page yet. */
export function useWaiting() {
  const [list, setList] = useState([]);
  useEffect(() => {
    let alive = true;
    const read = () => fetch("/api/family/proposals").then((r) => r.json()).then((r) => { if (alive) setList((r.proposals || []).filter((p) => p.counts?.pending)); }).catch(() => {});
    read();
    const timer = setInterval(() => { if (!document.hidden) read(); }, 30000);
    const back = () => { if (!document.hidden) read(); };
    document.addEventListener("hoard-proposal-applied", read);
    document.addEventListener("visibilitychange", back);
    return () => { alive = false; clearInterval(timer); document.removeEventListener("hoard-proposal-applied", read); document.removeEventListener("visibilitychange", back); };
  }, []);
  return list;
}

function OneWaiting({ proposal, onOpen }) {
  const store = useProposals(proposal.uri);
  if (!store) return null;
  return (
    <div className="k-espera">
      <ProposalBar store={store} />
      <ProposalList store={store} />
      {proposal.page && <p><a className="k-link" href={proposal.page} onClick={onOpen}>Abrir <span translate="no">{proposal.title}</span></a></p>}
    </div>
  );
}

/** The count of proposals to decide, in the bar of every page, and all of them behind it. */
export function Waiting() {
  const list = useWaiting();
  const [held, setHeld] = useState(null); // what was waiting when it was opened: a decision stays in sight, with its undo
  const total = list.reduce((n, p) => n + p.counts.pending, 0);
  if (!total && !held) return null;
  const open = () => { const seen = new Set(); setHeld(list.filter((p) => !seen.has(p.uri) && seen.add(p.uri)).map((p) => ({ ...p, page: p.title && p.url ? p.url.replace(/^\/+/, "") : "" }))); };
  return (
    <>
      {total > 0 && <button type="button" className="h-btn h-btn-0 k-espera-b" onClick={open} title="Propuestas por decidir" aria-label={`${total} por decidir`}>
        <span className="h-ins h-ins-on">{total}</span><span className="k-no-m">por decidir</span></button>}
      <Modal open={!!held} title="Propuestas por decidir" onClose={() => setHeld(null)}>
        {(held || []).map((p) => <OneWaiting key={p.uri} proposal={p} onOpen={() => setHeld(null)} />)}
      </Modal>
    </>
  );
}
