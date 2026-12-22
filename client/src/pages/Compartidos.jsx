import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { Records, useSelected } from "../components/Records.jsx";
import { Icon16 } from "../components/kit.jsx";
import { Datum, Page, Empty, useAction } from "../components/ui.jsx";
import { centsToText, dateShort, formatCents } from "../format.js";
import { useCopilotContext, useCopilotRefresh } from "../copilot-hooks.js";

function Settle({ row, unit, run, busy, onDone }) {
  const all = centsToText(row.balance_cents);
  const [amount, setAmount] = useState(all);
  useEffect(() => setAmount(all), [all]);
  useCopilotContext(() => ({ editors: amount !== all ? [{ kind: "settle-form", object_id: row.id, dirty: true, fields: { person: row.person, amount } }] : [] }));
  const submit = async (e) => {
    e.preventDefault();
    if (await run(() => api.splits.settle({ person: row.id, amount: amount.trim() }), "Devolución apuntada.")) onDone();
  };
  return (
    <form className="k-pie" onSubmit={submit}><label className="k-fila-c h-crece" style={{ flexWrap: "nowrap" }}><span className="k-t2">Ha devuelto</span><input className="h-campo num" style={{ width: 96 }} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /><span>{unit}</span></label>
      <button type="submit" className="h-btn h-btn-1" disabled={busy || !amount.trim()}>Apuntar</button></form>
  );
}

export default function Compartidos() {
  const { settings, notify } = useApp();
  const unit = settings?.currency_symbol || "€";
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(null);
  const [id, choose] = useSelected("person");
  const [run, busy] = useAction(notify);
  const load = useCallback(async () => {
    try { setData(await api.splits.balance()); setFailed(null); } catch (e) { setFailed(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useCopilotRefresh(() => { load(); });
  useCopilotContext(() => ({ view: { person: id || null } }));
  const rows = (data?.balances || []).map((r) => ({ ...r, id: r.person_ref || r.person })).sort((a, b) => Math.abs(b.balance_cents) - Math.abs(a.balance_cents));
  const chosen = rows.find((r) => r.id === id);
  const word = { owes_me: "Te debe", i_owe: "Le debes", settled: "En paz" };
  return (
    <Page title="Compartidos" wide status={data?.owed_to_me_cents > 0 ? <span className="num">Te deben {formatCents(data.owed_to_me_cents, unit)}</span> : undefined}
      inspector={chosen && <>
        <div className="k-insp-cab"><h2 translate="no">{chosen.person}</h2><button type="button" className="h-btn h-btn-0 h-btn-i k-no-m" aria-label="Cerrar el detalle" title="Cerrar" onClick={() => choose("")}><Icon16 n="x" /></button></div>
        <div className="h-rueda"><div className="k-insp">
          <div className="k-importe">{word[chosen.direction]} {chosen.direction !== "settled" && formatCents(Math.abs(chosen.balance_cents), unit)}</div>
          <div><div className="h-dato k-par"><span>Su parte</span><span className="num">{formatCents(chosen.owed_cents, unit)}</span></div>
            <div className="h-dato k-par"><span>Ha devuelto</span><span className="num">{formatCents(chosen.paid_cents, unit)}</span></div></div>
          <section className="k-parte"><header><h3>De qué</h3></header>
            <ul>{chosen.expenses.map((x) => <li key={x.tx_id}><a className="h-fila k-par" href={`#/movimientos?tx=${encodeURIComponent(x.tx_id)}`}><span className="num k-dia">{dateShort(x.date)}</span><span className="h-crece" translate={x.merchant ? "no" : undefined}>{x.merchant || "Sin concepto"}</span><span className="num">{formatCents(x.share_cents, unit)}</span></a></li>)}</ul></section>
        </div></div>
        {chosen.balance_cents > 0 && <Settle key={chosen.id} row={chosen} unit={unit} run={run} busy={busy} onDone={load} />}
      </>}>
      {failed && <p className="h-error" role="alert">No se pudo leer: {failed} <button type="button" className="k-link" onClick={load}>Reintentar</button></p>}
      {rows.length > 0 && <Records label="Personas" rows={rows} id={id} onChoose={choose} titleOf={(r) => r.person} dim={(r) => r.direction === "settled"}
        columns={[
          { key: "person", name: "Persona", own: true, cell: (r) => r.person },
          { key: "n", name: "Gastos", cls: "k-dk h-num num", width: 90, cell: (r) => r.expenses.length },
          { key: "since", name: "Desde", cls: "k-dk num", width: 130, cell: (r) => dateShort(r.oldest_open_date) },
          { key: "word", name: "", cls: "k-t2", width: 110, narrow: 84, cell: (r) => word[r.direction] },
          { key: "balance", name: "Queda", cls: "h-num num", width: 130, narrow: 100, cell: (r) => <b className="k-t1">{formatCents(Math.abs(r.balance_cents), unit)}</b> },
        ]} />}
      {data && !rows.length && <Empty text="Todavía no hay gastos repartidos" action={<a href="#/movimientos" className="h-btn">Elegir un gasto</a>} />}
    </Page>
  );
}
