import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../App.jsx";
import { Empty, Field, Section, useAction } from "./ui.jsx";
import AskMoney from "./AskMoney.jsx";
import CashChart from "./CashChart.jsx";
import { FamilyAnchor } from "./FamilyLinks.jsx";
import { useCopilotRefresh } from "../copilot-hooks.js";
import { isEnglish } from "../product-api.js";
import { centsToText, dateLabel, formatCents, parseAmount } from "../format.js";

const HORIZONS = [[30, "30 días", "30 days"], [90, "3 meses", "3 months"], [180, "6 meses", "6 months"], [365, "Un año", "One year"]];
const KEY = "ledger-cash-days";
const KINDS = {
  noted: ["Apuntado", "Noted"], subscription: ["Suscripción", "Subscription"], recurring: ["Cargo recurrente", "Recurring"], receivable: ["Factura pendiente", "Invoice due"],
  income: ["Ingreso habitual", "Regular income"], paper: ["Papel", "Paper"], bill: ["Por pagar", "To pay"], scenario: ["Escenario", "Scenario"],
};
const savedDays = () => { try { return HORIZONS.find(([n]) => n === Number(localStorage.getItem(KEY)))?.[0] || 90; } catch { return 90; } };

/** Which accounts the line counts, the cushion and whether the everyday spending is spread. */
function Counted({ cash, run, busy, onSaved, onClose, t }) {
  const { accounts, settings } = useApp();
  const same = accounts.filter((a) => !a.archived && a.currency === cash.currency);
  const [picked, setPicked] = useState(cash.accounts.map((a) => a.id));
  const [cushion, setCushion] = useState(cash.cushion_cents ? centsToText(cash.cushion_cents).trim() : "");
  const [daily, setDaily] = useState(true);
  useEffect(() => { api.cash.settings().then((s) => setDaily(s.daily)).catch(() => {}); }, []);
  const save = async (event) => {
    event.preventDefault();
    const cents = cushion.trim() ? parseAmount(cushion) : 0;
    if (cents === null || cents < 0) return;
    if (await run(() => api.cash.save({ accounts: picked, cushion_cents: cents, daily }), t("Guardado.", "Saved."))) { onClose(); await onSaved(); }
  };
  return (
    <form onSubmit={save} className="panel mb-4 space-y-3">
      <Field label={t("Colchón", "Cushion")} help={t("Lo que no debería faltar nunca.", "What should always remain.")} className="max-w-[220px]">
        <input className="field num" inputMode="decimal" value={cushion} onChange={(e) => setCushion(e.target.value)} placeholder="0,00" />
      </Field>
      <fieldset className="border-0 p-0 m-0">
        <legend className="label">{t("Cuentas que se miran", "Accounts counted")}</legend>
        {same.map((a) => <label key={a.id} className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={picked.includes(a.id)} onChange={() => setPicked((p) => (p.includes(a.id) ? p.filter((x) => x !== a.id) : [...p, a.id]))} />
          <span className="min-w-0 grow" translate="no">{a.name}</span><span className="num help">{formatCents(a.balance, a.currency === "EUR" ? settings?.currency_symbol || "€" : a.currency)}</span>
        </label>)}
      </fieldset>
      <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={daily} onChange={(e) => setDaily(e.target.checked)} />{t("Contar el gasto de cada día, por la media de tres meses", "Count everyday spending, from the three month average")}</label>
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !picked.length}>{t("Guardar", "Save")}</button>
        <button type="button" className="btn btn-sm" onClick={onClose}>{t("Cancelar", "Cancel")}</button>
      </div>
    </form>
  );
}

/** The money there will be each day from today on, with what is already known to come and go. */
export default function CashLine({ scenarioId, version }) {
  const { settings, accounts, notify } = useApp();
  const en = isEnglish();
  const t = (es, english) => (en ? english : es);
  const [days, setDays] = useState(savedDays);
  const [cash, setCash] = useState(null);
  const [failed, setFailed] = useState("");
  const [day, setDay] = useState("");
  const [all, setAll] = useState(false);
  const [counting, setCounting] = useState(false);
  const [run, busy] = useAction(notify);
  const request = useRef(0);
  const load = useCallback(async (papers = "auto") => {
    const ticket = ++request.current;
    try {
      const line = await api.cash.line({ days, scenario_id: scenarioId, papers });
      if (ticket === request.current) { setCash(line); setFailed(""); }
    } catch (e) { if (ticket === request.current) setFailed(e.message); }
  }, [days, scenarioId]);
  useEffect(() => { load(); return () => { request.current++; }; }, [load, accounts, version]);
  useEffect(() => { setDay(""); }, [days, scenarioId]);
  useCopilotRefresh(() => load());
  const horizon = (n) => { setDays(n); try { localStorage.setItem(KEY, n); } catch { /* the choice lasts while the page is open */ } };
  const unit = !cash || cash.currency === "EUR" ? settings?.currency_symbol || "€" : cash.currency;
  const money = (cents) => formatCents(cents, unit);
  const balance = new Map((cash?.days || []).map((d) => [d.date, d.cents]));
  const events = (day ? cash?.events.filter((e) => e.date === day) : cash?.events) || [];
  const shown = all || day ? events : events.slice(0, 8);
  const closePaper = async (p) => { if (await run(() => api.cash.closePaper({ deadline: p.id, tx_id: p.tx_id }), t("Cerrado en Kafka.", "Closed in Kafka."))) await load(); };
  const short = cash?.missing_cents > 0;

  return (
    <div className="mb-4">
      <Section title={t("El dinero de cada día", "Money of each day")} aside={<div className="flex flex-wrap justify-end gap-1" role="group" aria-label={t("Hasta cuándo", "How far")}>
        {HORIZONS.map(([n, es, english]) => <button key={n} type="button" className={`btn btn-sm ${days === n ? "btn-active" : ""}`} aria-pressed={days === n} onClick={() => horizon(n)}>{t(es, english)}</button>)}
      </div>}>
        {failed && <p className="expense" role="alert">{t("No se pudo calcular", "It could not be worked out")}: {failed} <button type="button" className="btn-link" onClick={() => load()}>{t("Reintentar", "Retry")}</button></p>}
        {!cash && !failed && <p className="help" role="status">{t("Calculando…", "Working it out…")}</p>}
        {cash && !cash.accounts.length && <Empty text={t("Hace falta una cuenta.", "An account is needed.")} action={<a href="#/cuentas" className="btn btn-primary">{t("Crear cuenta", "Create account")}</a>} />}
        {cash?.accounts.length > 0 && <>
          {short && <p className="rounded-md border p-3 mb-3 text-[13px] num" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)", borderColor: "var(--line)" }} role="status">
            {cash.short_from === cash.today ? t("Ya faltan", "Already short by")
              : t(`El ${dateLabel(cash.short_from)} ${cash.cushion_cents ? "bajas del colchón" : "te quedas en números rojos"}. Faltan`, `On ${dateLabel(cash.short_from)} you ${cash.cushion_cents ? "go under the cushion" : "go into the red"}. Short by`)} <strong>{money(cash.missing_cents)}</strong></p>}
          {!cash.asked && <>
            <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
              {[[t("Hoy", "Today"), cash.start_cents], [t(`Lo más bajo, el ${dateLabel(cash.lowest.date)}`, `Lowest, on ${dateLabel(cash.lowest.date)}`), cash.lowest.cents],
                [t(`El ${dateLabel(cash.to)}`, `On ${dateLabel(cash.to)}`), cash.end_cents], ...(cash.daily_cents > 0 ? [[t("Gasto de cada día", "Everyday spending"), cash.daily_cents]] : [])].map(([label, cents], i) => (
                <div key={label}><div className="help">{label}</div><div className={`num text-[20px] font-semibold ${i < 3 && cents < cash.cushion_cents ? "expense" : ""}`}>{money(cents)}</div></div>))}
            </div>
            <CashChart cash={cash} unit={unit} day={day} onDay={(d) => setDay((now) => (now === d ? "" : d))} />
          </>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-sm" aria-expanded={counting} onClick={() => setCounting((v) => !v)}>{t("Colchón y cuentas", "Cushion and accounts")}</button>
            <button type="button" className="btn btn-sm" onClick={() => load("fresh")}>{t("Volver a leer los papeles de Kafka", "Read Kafka papers again")}</button>
            <span className="help">{cash.papers.ok ? t(cash.papers.count === 1 ? "1 papel de Kafka con importe" : `${cash.papers.count} papeles de Kafka con importe`, cash.papers.count === 1 ? "1 Kafka paper with an amount" : `${cash.papers.count} Kafka papers with an amount`)
              : cash.papers.at ? t(`Kafka no responde: papeles del ${dateLabel(cash.papers.at.slice(0, 10))}`, `Kafka does not answer: papers of ${dateLabel(cash.papers.at.slice(0, 10))}`) : t("Kafka no responde: sin sus papeles", "Kafka does not answer: without its papers")}</span>
          </div>
        </>}
      </Section>
      {cash?.accounts.length > 0 && <div className="mt-4">
        {counting && <Counted cash={cash} run={run} busy={busy} onSaved={() => load()} onClose={() => setCounting(false)} t={t} />}
        {cash.asked && <AskMoney cash={cash} onSaved={() => load()} className="mb-4" />}
        {short && <Section title={t("Cómo llegar", "How to get there")} className="mb-4">
          {cash.ways.length ? <ul className="divide-y">{cash.ways.map((w) => (
            <li key={`${w.kind}-${w.label}-${w.path}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[13px]">
              <span>{w.kind === "claim" ? t("Cobrar lo atrasado de ", "Collect what is overdue from ") : t("Traer de ", "Move from ")}<strong>{w.label}</strong></span>
              <span className="flex items-center gap-2"><strong className="num">{money(w.amount_cents)}</strong>
                <a className="btn btn-sm" href={w.kind === "claim" ? w.path : `#/movimientos?${new URLSearchParams({ nuevo: "traspaso", de: w.account_id, a: w.to_account_id, importe: centsToText(w.amount_cents).trim() })}`}>{w.kind === "claim" ? t("Ver la factura", "See the invoice") : t("Traspasar", "Transfer")}</a></span>
            </li>))}</ul>
            : <p className="help">{t("No hay facturas atrasadas ni dinero en otra cuenta.", "No overdue invoices and no money in another account.")} <a className="btn-link" href="#/suscripciones">{t("Repasar las suscripciones", "Go over the subscriptions")}</a></p>}
        </Section>}
        {cash.paid_papers.length > 0 && <Section title={t("Pagado, y abierto en Kafka", "Paid, and still open in Kafka")} className="mb-4">
          <ul className="divide-y">{cash.paid_papers.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[13px]">
              <span className="min-w-0 [overflow-wrap:anywhere]"><FamilyAnchor uri={p.uri} className="btn-link">{p.title}</FamilyAnchor></span>
              <span className="flex flex-wrap items-center gap-2"><span className="num">{money(p.amount_cents)}</span>
                <a className="btn btn-sm" href={`#/movimientos?tx=${encodeURIComponent(p.tx_id)}`}>{t("Ver el pago", "See the payment")}</a>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => closePaper(p)}>{t("Cerrar en Kafka", "Close in Kafka")}</button></span>
            </li>))}</ul>
        </Section>}
        <Section title={day ? (day === cash.today ? t("Hoy", "Today") : t(`El ${dateLabel(day)}`, `On ${dateLabel(day)}`)) : t("Lo que viene", "Coming up")}
          aside={day && <button type="button" className="btn btn-sm" onClick={() => setDay("")}>{t("Verlo todo", "See all")}</button>}>
          {shown.length ? <div className="overflow-x-auto"><table className="table">
            <thead><tr><th>{t("Día", "Day")}</th><th>{t("Qué", "What")}</th><th className="r">{t("Importe", "Amount")}</th>{!cash.asked && <th className="r hidden sm:table-cell">{t("Quedan", "Left")}</th>}</tr></thead>
            <tbody>{shown.map((e, i) => (
              <tr data-hoard-thing={e.uri} data-hoard-type="deadline" data-hoard-title={e.title || e.label} key={`${e.source}-${e.date}-${i}`}>
                <td className="num whitespace-nowrap">{dateLabel(e.date)}</td>
                <td className="[overflow-wrap:anywhere]">{e.kind === "paper" ? <FamilyAnchor uri={e.uri} className="btn-link">{e.title}</FamilyAnchor> : e.path ? <a className="btn-link" href={e.path}>{e.label}</a> : e.label}
                  <span className="chip ml-1">{KINDS[e.kind]?.[en ? 1 : 0] || e.kind}</span>
                  {e.estimated && <span className="help ml-1">{t("más o menos", "roughly")}</span>}
                  {e.instead_of_cents && Math.abs(e.instead_of_cents - e.amount_cents) > 99 && <span className="help ml-1">{t("se esperaban", "expected")} {money(Math.abs(e.instead_of_cents))}</span>}</td>
                <td className={`r num whitespace-nowrap ${e.amount_cents < 0 ? "expense" : "income"}`}>{money(e.amount_cents)}</td>
                {!cash.asked && <td className={`r num whitespace-nowrap hidden sm:table-cell ${(balance.get(e.date) ?? 0) < cash.cushion_cents ? "expense" : ""}`}>{shown[i + 1]?.date === e.date ? "" : money(balance.get(e.date) ?? 0)}</td>}
              </tr>))}</tbody>
          </table></div> : <p className="help">{day ? t("Nada ese día, salvo el gasto corriente.", "Nothing that day, apart from everyday spending.") : t("Nada a la vista en estos días.", "Nothing in sight in these days.")}</p>}
          {!day && events.length > 8 && <button type="button" className="btn-link mt-2 text-[13px]" onClick={() => setAll((v) => !v)}>{all ? t("Ver menos", "Show less") : t(`Ver las ${events.length} partidas`, `See all ${events.length}`)}</button>}
        </Section>
      </div>}
    </div>
  );
}
