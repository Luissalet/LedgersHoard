import React, { useCallback, useEffect, useState } from "react";
import { useApp } from "../context.js";
import { Icon16 } from "../components/kit.jsx";
import { Missing, RecordForm, Records, useSelected } from "../components/Records.jsx";
import { Datum, Empty, Modal, Page, useAction } from "../components/ui.jsx";
import { productRequest } from "../product-api.js";
import { centsToText, dateShort, formatCents, today } from "../format.js";
import { useCopilotRefresh } from "../copilot-hooks.js";

const PATH = "/api/savings-goals";

function Contributions({ goal, unit, act, busy, version }) {
  const [history, setHistory] = useState(null);
  const [form, setForm] = useState({ amount: "", date: today(), note: "" });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  useEffect(() => {
    let alive = true;
    productRequest(`${PATH}/${goal.id}`).then((g) => alive && setHistory(g.contributions)).catch(() => {});
    return () => { alive = false; };
  }, [goal.id, version]);
  const add = async (sign) => {
    if (!form.amount.trim()) return;
    const amount = form.amount.trim().replace(/^[-−+]/, "");
    if (await act(() => productRequest(`${PATH}/${goal.id}/contributions`, "POST", { ...form, amount: sign < 0 ? `-${amount}` : amount }), sign < 0 ? "Retirada apuntada." : "Aportación apuntada.")) setForm({ amount: "", date: today(), note: "" });
  };
  const onKey = (e) => { if (e.key === "Enter") { e.preventDefault(); add(1); } };
  return (
    <>
      {!goal.archived && <section className="k-parte">
        <Datum label="Importe"><input className="h-campo num" inputMode="decimal" value={form.amount} onChange={set("amount")} onKeyDown={onKey} /></Datum>
        <Datum label="Fecha"><input className="h-campo" type="date" value={form.date} onChange={set("date")} /></Datum>
        <Datum label="Nota"><input className="h-campo" value={form.note} onChange={set("note")} onKeyDown={onKey} /></Datum>
        <div className="k-fila-c k-fin-c mt-2"><button type="button" className="h-btn h-btn-0" disabled={busy || !form.amount.trim()} onClick={() => add(-1)}>Retirar</button><button type="button" className="h-btn" disabled={busy || !form.amount.trim()} onClick={() => add(1)}>Apartar</button></div>
      </section>}
      {history?.length > 0 && <section className="k-parte"><header><h3>Aportaciones</h3></header>
        <ul>{history.map((c) => <li key={c.id} className="h-dato k-par"><span><span className="num k-dia">{dateShort(c.date)}</span><span translate="no">{c.note}</span></span><span className={`num ${c.amount_cents > 0 ? "income" : ""}`}>{formatCents(c.amount_cents, unit)}</span></li>)}</ul></section>}
    </>
  );
}

export default function SavingsGoals() {
  const { notify, settings } = useApp();
  const unit = (g) => (g.currency === "EUR" ? settings?.currency_symbol || "€" : g.currency);
  const [goals, setGoals] = useState(null);
  const [failed, setFailed] = useState(null);
  const [version, setVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const [id, choose] = useSelected("goal");
  const [run, busy] = useAction(notify);
  const load = useCallback(async () => {
    try { setGoals(await productRequest(PATH)); setFailed(null); setVersion((n) => n + 1); } catch (e) { setFailed(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useCopilotRefresh(load);
  const act = async (fn, text) => { const out = await run(fn, text); if (out) await load(); return out; };
  const clean = (values) => ({ ...values, ...("due_date" in values ? { due_date: values.due_date || null } : {}), ...("currency" in values ? { currency: values.currency.toUpperCase() } : {}) });
  const fields = (own) => [
    { key: "name", label: "Para qué", required: true, maxLength: 120, first: true },
    { key: "target", label: "Hacen falta", type: "amount", required: true },
    !own && { key: "currency", label: "Moneda", required: true, minLength: 3, maxLength: 3, style: { textTransform: "uppercase", width: 80 } },
    { key: "due_date", label: "Para cuándo", type: "date" },
  ];
  const chosen = goals?.find((g) => g.id === id);
  const patch = (g, values, text = "Objetivo guardado.") => act(() => productRequest(`${PATH}/${g.id}`, "PATCH", clean(values)), text);
  const menu = (g) => g && [{ label: g.archived ? "Recuperar" : "Archivar", icon: "archivo", run: () => patch(g, { archived: !g.archived }, g.archived ? "Objetivo recuperado." : "Objetivo archivado.") }];
  const rows = [...(goals || [])].sort((a, b) => a.archived - b.archived);
  return (
    <Page title="Ahorro" wide actions={<button className="h-btn h-btn-1" type="button" aria-label="Nuevo objetivo" onClick={() => setAdding(true)}><Icon16 n="mas" /><span className="k-no-m">Nuevo objetivo</span></button>}
      inspector={chosen ? (
        <RecordForm key={chosen.id} id={chosen.id} initial={{ name: chosen.name, target: centsToText(chosen.target_cents), due_date: chosen.due_date || "" }} fields={fields(true)} editor={{ kind: "savings-goal-form" }} busy={busy} title={chosen.name} items={() => menu(chosen)} onClose={() => choose("")}
          onSave={async (values) => !!(await patch(chosen, values))}>
          <div><div className="h-dato k-par"><span>Apartado</span><b className="num">{formatCents(chosen.saved_cents, unit(chosen))}</b></div>
            {chosen.remaining_cents > 0 ? <div className="h-dato k-par"><span>Falta</span><span className="num">{formatCents(chosen.remaining_cents, unit(chosen))}</span></div> : <p className="income">Objetivo alcanzado</p>}
            {!!chosen.monthly_cents && <div className="h-dato k-par"><span>Al mes, para llegar</span><span className="num">{formatCents(chosen.monthly_cents, unit(chosen))}</span></div>}</div>
          <Contributions goal={chosen} unit={unit(chosen)} act={act} busy={busy} version={version} />
        </RecordForm>
      ) : id && goals && <Missing onClose={() => choose("")} />}>
      {failed && <p className="h-error" role="alert">No se pudieron leer: {failed} <button type="button" className="k-link" onClick={load}>Reintentar</button></p>}
      {rows.length > 0 && <Records label="Objetivos de ahorro" rows={rows} id={id} onChoose={choose} titleOf={(g) => g.name} menu={menu} groupOf={(g) => (g.archived ? "Archivados" : undefined)} dim={(g) => g.archived}
        columns={[
          { key: "name", name: "Objetivo", own: true, cell: (g) => g.name },
          { key: "bar", name: "", cls: "k-dk", width: 220, cell: (g) => <span className="k-gasto" style={{ display: "block" }} role="meter" aria-valuemin="0" aria-valuemax={g.target_cents} aria-valuenow={g.saved_cents} aria-label={g.name}><span style={{ width: `${Math.max(0, Math.min(100, (g.saved_cents / g.target_cents) * 100))}%` }} /></span> },
          { key: "saved", name: "Apartado", cls: "h-num num", width: 130, narrow: 100, cell: (g) => <b className="k-t1">{formatCents(g.saved_cents, unit(g))}</b> },
          { key: "target", name: "Hacen falta", cls: "h-num num", width: 130, narrow: 100, cell: (g) => formatCents(g.target_cents, unit(g)) },
          { key: "monthly", name: "Al mes", cls: "k-dk h-num num", width: 110, cell: (g) => (g.monthly_cents ? formatCents(g.monthly_cents, unit(g)) : "") },
          { key: "due", name: "Para", cls: "k-dk num", width: 120, cell: (g) => dateShort(g.due_date) },
        ]} />}
      {goals && !rows.length && <Empty text="Todavía no hay objetivos" action={<button type="button" className="h-btn" onClick={() => setAdding(true)}>Nuevo objetivo</button>} />}
      <Modal open={adding} title="Nuevo objetivo" onClose={() => setAdding(false)}>
        <RecordForm initial={{ name: "", target: "", currency: "EUR", due_date: "" }} fields={fields(false)} editor={{ kind: "savings-goal-new" }} busy={busy} submit="Crear" onCancel={() => setAdding(false)}
          onSave={async (values) => { const out = await act(() => productRequest(PATH, "POST", clean(values)), "Objetivo creado."); if (out) { setAdding(false); choose(out.id); } return !!out; }} />
      </Modal>
    </Page>
  );
}
