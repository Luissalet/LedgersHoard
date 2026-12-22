import AskMoney from "../components/AskMoney.jsx";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import CashChart from "../components/CashChart.jsx";
import { FamilyAnchor } from "../components/FamilyLinks.jsx";
import { useAddressParam } from "../components/FamilyArrival.jsx";
import { Icon16, MenuButton } from "../components/kit.jsx";
import { useProposals } from "../components/ProposalMarks.jsx";
import { useSelected } from "../components/Records.jsx";
import ScenarioPanel from "../components/ScenarioPanel.jsx";
import { Datum, Empty, Modal, Page, Section, useAction } from "../components/ui.jsx";
import { addMonths, centsToText, dateShort, formatCents, monthLabel, parseAmount, thisMonth } from "../format.js";
import { useCopilotContext, useCopilotRefresh } from "../copilot-hooks.js";

const HORIZONS = [[30, "30 días"], [90, "3 meses"], [180, "6 meses"], [365, "Un año"]];
const KEY = "ledger-cash-days";
const ICONS = { noted: "lista", subscription: "girar", recurring: "reloj", receivable: "factura", income: "mas", paper: "documento", bill: "correo", scenario: "camino" };
const savedDays = () => { try { return HORIZONS.find(([n]) => n === Number(localStorage.getItem(KEY)))?.[0] || 90; } catch { return 90; } };

function Counted({ cash, act, busy, onClose }) {
  const { accounts } = useApp();
  const same = accounts.filter((a) => !a.archived && a.currency === cash.currency);
  const [picked, setPicked] = useState(cash.accounts.map((a) => a.id));
  const [cushion, setCushion] = useState(cash.cushion_cents ? centsToText(cash.cushion_cents) : "");
  const [daily, setDaily] = useState(cash.daily_cents > 0 || null);
  useEffect(() => { api.cash.settings().then((s) => setDaily(s.daily)).catch(() => {}); }, []);
  const save = async (event) => {
    event.preventDefault();
    const cents = cushion.trim() ? parseAmount(cushion) : 0;
    if (cents === null || cents < 0) return;
    if (await act(() => api.cash.save({ accounts: picked, cushion_cents: cents, daily: !!daily }), "Guardado.")) onClose();
  };
  return (
    <form onSubmit={save}>
      <Datum label="Colchón"><span className="k-fila-c"><input className="h-campo num" style={{ width: 110 }} inputMode="decimal" value={cushion} onChange={(e) => setCushion(e.target.value)} placeholder="0,00" /><span className="k-t2">que no debería faltar nunca</span></span></Datum>
      <div className="k-parte mt-2"><h3>Cuentas que se miran</h3>
        {same.map((a) => <label key={a.id} className="k-opcion"><input type="checkbox" className="h-cas" checked={picked.includes(a.id)} onChange={() => setPicked((p) => (p.includes(a.id) ? p.filter((x) => x !== a.id) : [...p, a.id]))} /><span className="h-crece" translate="no">{a.name}</span><span className="num k-t2">{formatCents(a.balance, a.currency)}</span></label>)}</div>
      <div className="k-parte mt-2"><label className="k-opcion"><input type="checkbox" role="switch" className="h-int" checked={!!daily} onChange={(e) => setDaily(e.target.checked)} />Contar el gasto de cada día, por la media de tres meses</label></div>
      <div className="h-pie"><button type="button" className="h-btn" onClick={onClose}>Cancelar</button><button type="submit" className="h-btn h-btn-1" disabled={busy || !picked.length}>Guardar</button></div>
    </form>
  );
}

/** Two alternatives month by month, over the balances already recorded. */
function MonthTable({ scenario, scenarios, symbol, version }) {
  const [from, setFrom] = useState(addMonths(thisMonth(), 1));
  const [months, setMonths] = useState(6);
  const [against, setAgainst] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    api.compareForecasts(scenario || undefined, against || undefined, from, months).then((r) => { if (alive) { setData(r); setError(""); } }).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [scenario, against, from, months, version]);
  useCopilotContext(() => ({ view: { scenario: scenario || null, comparison_scenario: against || null, from, months } }));
  const unit = (c) => (c === "EUR" ? symbol : c);
  const nameOf = (id) => scenarios.find((s) => s.id === id)?.name;
  return (
    <>
      <div className="k-fila-c mb-2">
        <label className="k-fila-c"><span className="k-t2">Desde</span><input className="h-campo" style={{ width: 150 }} type="month" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <select className="h-sel" style={{ width: 120 }} aria-label="Meses" value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[3, 6, 12, 24].map((n) => <option key={n} value={n}>{n} meses</option>)}</select>
        <label className="k-fila-c"><span className="k-t2">Al lado de</span><select className="h-sel" style={{ width: 190 }} value={against} onChange={(e) => setAgainst(e.target.value)}><option value="">Lo ya apuntado</option>{scenarios.filter((s) => s.id !== scenario).map((s) => <option key={s.id} value={s.id} translate="no">{s.name}</option>)}</select></label>
      </div>
      {error && <p className="h-error" role="alert">{error}</p>}
      {data && <div className="k-rueda-x"><table className="h-tabla k-suelta">
        <thead><tr><th>Al cerrar</th><th className="r" translate={against ? "no" : undefined}>{nameOf(against) || "Lo ya apuntado"}</th><th className="r" translate={scenario ? "no" : undefined}>{nameOf(scenario) || "Sin escenario"}</th><th className="r">Diferencia</th></tr></thead>
        <tbody>{data.rows.map((row) => (
          <tr key={row.month}><td><details><summary>{monthLabel(row.month)}</summary>{row.accounts.map((a) => <div key={a.account_id} className="h-dato k-par"><span translate="no">{a.name}</span><span className="num">{formatCents(a.left_balance, unit(a.currency))}</span></div>)}</details></td>
            {["right_balance", "left_balance", "difference"].map((key) => <td key={key} className="r num">{row.currencies.map((c) => <div key={c.currency}>{key === "difference" ? formatCents(-c.difference, unit(c.currency)) : formatCents(c[key], unit(c.currency))}</div>)}</td>)}</tr>))}</tbody>
      </table></div>}
    </>
  );
}

export default function Prevision() {
  const { settings, accounts, notify, refresh } = useApp();
  const symbol = settings?.currency_symbol || "€";
  const [days, setDays] = useState(savedDays);
  const [id, choose] = useSelected("scenario");
  const [cash, setCash] = useState(null);
  const [failed, setFailed] = useState(null);
  const [scenarios, setScenarios] = useState([]);
  const [scenario, setScenario] = useState(null);
  const [version, setVersion] = useState(0);
  const [day, setDay] = useState("");
  const [dialog, setDialog] = useState("");
  const [name, setName] = useState("");
  const [run, busy] = useAction(notify);
  const proposals = useProposals(scenario ? `hoard://ledger/scenario/${scenario.id}` : "");
  const line = useAddressParam("line");
  const load = useCallback(async (papers = "auto") => {
    try {
      const [list, detail] = await Promise.all([api.scenarios.list(), id ? api.scenarios.get(id).catch((e) => { if (e.status === 404) return null; throw e; }) : null]);
      const line = await api.cash.line({ days, scenario_id: detail?.id, papers });
      setScenarios(list); setScenario(detail); setCash(line); setFailed(null); setVersion((n) => n + 1);
    } catch (e) { setFailed(e.message); }
  }, [days, id]);
  useEffect(() => { load(); }, [load, accounts]);
  useCopilotRefresh(() => load());
  useCopilotContext(() => ({ view: { scenario: id || null, cash_days: days, ...(cash ? { lowest: cash.lowest, short_from: cash.short_from, missing_cents: cash.missing_cents } : {}), ...(day ? { day } : {}) } }));
  useEffect(() => { if (line && scenario) document.getElementById(`ledger-record-${line}`)?.scrollIntoView({ block: "center" }); }, [line, scenario]);
  const act = async (fn, text) => { const out = await run(fn, text); if (out) await load(); return out; };
  const horizon = (n) => { setDays(n); try { localStorage.setItem(KEY, n); } catch { /* the choice lasts while the page is open */ } };
  const create = async (event) => {
    event.preventDefault();
    const out = await run(() => api.scenarios.create({ name }), "Escenario creado.");
    if (out) { setName(""); setDialog(""); choose(out.id); }
  };
  const unit = !cash || cash.currency === "EUR" ? symbol : cash.currency;
  const money = (cents) => formatCents(cents, unit);
  const balance = useMemo(() => new Map((cash?.days || []).map((d) => [d.date, d.cents])), [cash]);
  const events = day ? cash?.events.filter((e) => e.date === day) || [] : cash?.events || [];
  const groups = useMemo(() => { const out = new Map(); for (const e of events) { const m = e.date.slice(0, 7); out.set(m, [...(out.get(m) || []), e]); } return [...out]; }, [events]);
  const closePaper = (p) => act(() => api.cash.closePaper({ deadline: p.id, tx_id: p.tx_id }), "Cerrado en Kafka.");
  const short = cash?.missing_cents > 0;
  return (
    <Page title="Previsión" wide
      tools={<><select className="h-sel k-solo-m" style={{ width: 104 }} aria-label="Hasta cuándo" value={days} onChange={(e) => horizon(Number(e.target.value))}>{HORIZONS.map(([n, label]) => <option key={n} value={n}>{label}</option>)}</select>
        <div className="h-seg k-no-m" role="group" aria-label="Hasta cuándo">{HORIZONS.map(([n, label]) => <button key={n} type="button" aria-pressed={days === n} onClick={() => horizon(n)}>{label}</button>)}</div></>}
      notice={short && <div className="h-aviso" role="status"><span className="h-crece num">{cash.short_from === cash.today ? "Ya faltan" : `El ${dateShort(cash.short_from)} ${cash.cushion_cents ? "bajas del colchón" : "te quedas en números rojos"}. Faltan`} {money(cash.missing_cents)}</span></div>}
      status={cash && <span>{cash.papers.ok ? (cash.papers.count === 1 ? "1 papel de Kafka con importe" : `${cash.papers.count} papeles de Kafka con importe`) : cash.papers.at ? `Kafka no responde: papeles del ${dateShort(cash.papers.at.slice(0, 10))}` : "Kafka no responde: sin sus papeles"}</span>}
      actions={<><select className="h-sel k-escena" aria-label="Escenario" value={scenario?.id || ""} onChange={(e) => (e.target.value === "+" ? setDialog("new") : choose(e.target.value))}><option value="">Sin escenario</option>{scenarios.map((s) => <option key={s.id} value={s.id} translate="no">{s.name}</option>)}<option value="+">Nuevo escenario</option></select>
        <MenuButton label="Más" items={[{ label: "Colchón y cuentas", icon: "ajustes", run: () => setDialog("counted") }, { label: "Nuevo escenario", icon: "camino", run: () => setDialog("new") }, { label: "Volver a leer los papeles de Kafka", icon: "documento", run: () => load("fresh") }]} /></>}
      inspector={scenario && <ScenarioPanel key={scenario.id} scenario={scenario} proposals={proposals} act={act} busy={busy} onClose={() => choose("")} onRemoved={() => choose("")} />}>
      {failed && <p className="h-error" role="alert">No se pudo calcular: {failed} <button type="button" className="k-link" onClick={() => load()}>Reintentar</button></p>}
      {!cash && !failed && <span className="h-carga" role="status">Calculando</span>}
      {cash && !cash.accounts.length && <Empty text="Hace falta una cuenta" action={<a href="#/cuentas" className="h-btn h-btn-1">Crear cuenta</a>} />}
      {cash?.accounts.length > 0 && cash.asked && <AskMoney cash={cash} onSaved={() => load()} />}
      {cash?.accounts.length > 0 && <>
        {!cash.asked && <><div className="k-cifras">
          <button type="button" onClick={() => setDay(cash.today)}><span>Hoy</span><b>{money(cash.start_cents)}</b></button>
          <button type="button" onClick={() => setDay(cash.lowest.date)}><span>Lo más bajo, el {dateShort(cash.lowest.date)}</span><b className={cash.lowest.cents < cash.cushion_cents ? "k-malo" : ""}>{money(cash.lowest.cents)}</b></button>
          <div><span>El {dateShort(cash.to)}</span><b>{money(cash.end_cents)}</b></div>
          {cash.daily_cents > 0 && <div><span>Gasto de cada día</span><b>{money(cash.daily_cents)}</b></div>}
        </div>
        <CashChart cash={cash} unit={unit} day={day} onDay={(d) => setDay((now) => (now === d ? "" : d))} /></>}
        {short && <Section title="Cómo llegar">
          {cash.ways.length ? <ul className="k-lista">{cash.ways.map((w) => (
            <li key={`${w.kind}-${w.label}-${w.path}`} className="k-fila-c"><Icon16 n={w.kind === "claim" ? "factura" : "cambio"} /><span className="h-crece">{w.kind === "claim" ? "Cobrar lo atrasado de " : "Traer de "}<b translate="no">{w.label}</b></span><b className="num">{money(w.amount_cents)}</b>
              <a className="h-btn h-btn-s" href={w.kind === "claim" ? w.path : `#/movimientos?${new URLSearchParams({ nuevo: "traspaso", de: w.account_id, a: w.to_account_id, importe: centsToText(w.amount_cents) })}`}>{w.kind === "claim" ? "Ver la factura" : "Traspasar"}</a></li>))}</ul>
            : <p>No hay facturas atrasadas ni dinero en otra cuenta. <a className="k-link" href="#/suscripciones">Repasar las suscripciones</a></p>}
        </Section>}
        {cash.paid_papers.length > 0 && <Section title="Pagado, y abierto en Kafka"><ul className="k-lista">{cash.paid_papers.map((p) => (
          <li key={p.id} className="k-fila-c"><Icon16 n="documento" /><span className="h-crece"><FamilyAnchor uri={p.uri} className="k-link"><span translate="no">{p.title}</span></FamilyAnchor></span><span className="num">{money(p.amount_cents)}</span>
            <a className="h-btn h-btn-0 h-btn-s" href={`#/movimientos?tx=${encodeURIComponent(p.tx_id)}`}>Ver el pago</a><button type="button" className="h-btn h-btn-s" disabled={busy} onClick={() => closePaper(p)}>Cerrar en Kafka</button></li>))}</ul></Section>}
        <Section title={day ? (day === cash.today ? "Hoy" : `El ${dateShort(day)}`) : "Lo que viene"} aside={day && <button type="button" className="h-btn h-btn-0 h-btn-s" onClick={() => setDay("")}>Verlo todo</button>}>
          {events.length ? <table className="h-tabla k-viene"><thead><tr><th style={{ width: 84 }}>Día</th><th>Qué</th><th className="r" style={{ width: 116 }}>Importe</th>{!cash.asked && <th className="r k-dk" style={{ width: 130 }}>Quedan</th>}</tr></thead>
            {groups.map(([month, list]) => <tbody key={month}>{!day && groups.length > 1 && <tr className="k-grupo-tr"><td colSpan={2}>{monthLabel(month)}</td><td className="r num">{money(list.reduce((s, e) => s + e.amount_cents, 0))}</td><td className="k-dk" /></tr>}
              {list.map((e, i) => (
                <tr key={`${e.source}-${e.date}-${i}`} data-hoard-thing={e.uri} data-hoard-type={e.kind === "receivable" ? "expense" : "deadline"} data-hoard-title={e.title || e.label}>
                  <td className="num k-t2">{dateShort(e.date)}</td>
                  <td><span className="k-corta k-con-punto"><Icon16 n={ICONS[e.kind]} className="k-t3" />{e.kind === "paper" ? <FamilyAnchor uri={e.uri} className="k-link"><span translate="no">{e.title}</span></FamilyAnchor> : e.path ? <a className="k-link" href={e.path} translate="no">{e.label}</a> : <span translate="no">{e.label}</span>}
                    {e.estimated && <span className="k-t3">más o menos</span>}{e.instead_of_cents && Math.abs(e.instead_of_cents - e.amount_cents) > 99 && <span className="k-t3">se esperaban {money(Math.abs(e.instead_of_cents))}</span>}</span></td>
                  <td className={`r num ${e.amount_cents > 0 ? "income" : ""}`}>{money(e.amount_cents)}</td>
                  {!cash.asked && <td className={`r num k-dk ${(balance.get(e.date) ?? 0) < cash.cushion_cents ? "k-malo" : "k-t2"}`}>{list[i + 1]?.date === e.date ? "" : money(balance.get(e.date) ?? 0)}</td>}
                </tr>))}</tbody>)}
          </table> : <p className="k-t2">{day ? "Nada ese día, salvo el gasto corriente." : "Nada a la vista en estos días."}</p>}
        </Section>
        {!cash.asked && <details className="k-bloque"><summary>Mes a mes, por cuenta</summary><div className="mt-3"><MonthTable scenario={scenario?.id || ""} scenarios={scenarios} symbol={symbol} version={version} /></div></details>}
      </>}
      <Modal open={dialog === "counted" && !!cash} title="Colchón y cuentas" onClose={() => setDialog("")}>{cash && <Counted cash={cash} act={act} busy={busy} onClose={() => setDialog("")} />}</Modal>
      <Modal open={dialog === "new"} title="Nuevo escenario" onClose={() => setDialog("")}><form onSubmit={create}><Datum label="Nombre"><input className="h-campo" value={name} maxLength={100} required onChange={(e) => setName(e.target.value)} placeholder="Mudanza" /></Datum>
        <div className="h-pie"><button type="button" className="h-btn" onClick={() => setDialog("")}>Cancelar</button><button type="submit" className="h-btn h-btn-1" disabled={busy || !name.trim()}>Crear</button></div></form></Modal>
    </Page>
  );
}
