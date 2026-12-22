import AskMoney from "../components/AskMoney.jsx";
import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { Page, Section, MonthPicker, Empty } from "../components/ui.jsx";
import { SideGroup, SideRow } from "../components/Frame.jsx";
import { write } from "../components/Gestures.jsx";
import { Icon16 } from "../components/kit.jsx";
import UpcomingFinances from "../components/UpcomingFinances.jsx";
import { addMonths, dateShort, formatCents, monthEnd, monthLabel, thisMonth } from "../format.js";
import { say } from "../i18n.js";
import { useCopilotContext, useCopilotRefresh } from "../copilot-hooks.js";

const listOf = (filter) => `#/movimientos?${new URLSearchParams(filter)}`;
const inMonth = (month, extra = {}) => ({ from: `${month}-01`, to: monthEnd(month), ...extra });

/** Twelve months of one category, the one on screen last. */
function Year({ line, symbol, month }) {
  const most = Math.max(...line.history, 1);
  return (
    <svg className="k-anyo" viewBox="0 0 96 18" preserveAspectRatio="none" role="img" aria-label={`Doce meses de ${line.name}`}>
      {line.history.map((spent, i) => { const tall = spent ? Math.max(1.5, (spent / most) * 18) : 0.75; return <rect key={i} x={i * 8} y={18 - tall} width="6" height={tall}><title>{`${monthLabel(addMonths(month, i - 11))}: ${formatCents(spent, symbol)}`}</title></rect>; })}
    </svg>
  );
}

/** What was spent in each category, over its budget; a mark says where the month stands today. */
export function BudgetBars({ lines, symbol, month }) {
  const expense = lines.filter((l) => l.kind === "expense" && (l.spent > 0 || l.budget)).sort((a, b) => b.spent - a.spent);
  if (!expense.length) return <p className="k-t2">Sin gastos este mes.</p>;
  const most = Math.max(...expense.map((l) => l.spent));
  const now = new Date();
  const passed = month === thisMonth() ? now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() : null;
  return (
    <ul className="k-cats">
      {expense.map((l) => {
        const share = l.budget ? Math.min(1, l.spent / l.budget) : l.spent / most;
        return (
          <li key={l.id || "none"}>
            <a href={listOf(inMonth(month, { category: l.id || "none" }))}>
              <i className="k-punto" data-look="data" style={{ background: l.color || "var(--hoard-tinta-off)" }} />
              <span className="k-corta" translate={l.id ? "no" : undefined}>{l.name}</span>
              <span className={`num ${l.over ? "k-malo" : ""}`}>{formatCents(l.spent, symbol)}</span>
              <span className="num k-t3 k-cat-de" title={l.carried ? `Con ${formatCents(l.carried, symbol)} de meses anteriores` : undefined}>{l.budget != null ? (l.over ? `${formatCents(l.spent - l.budget, symbol)} de más` : `quedan ${formatCents(l.remaining, symbol)}`) : l.usual ? `suelen ser ${formatCents(l.usual, symbol)}` : ""}</span>
              {l.budget != null ? (
                <span className={`k-gasto ${l.over ? "k-pasa" : ""}`} role="meter" aria-valuemin="0" aria-valuemax={l.budget} aria-valuenow={l.spent} aria-label={`${l.name}: ${l.pct} % del presupuesto`}>
                  <span style={{ width: `${share * 100}%` }} />{passed !== null && <i style={{ left: `${passed * 100}%` }} />}
                </span>
              ) : l.history?.slice(0, -1).some(Boolean) ? <Year line={l} symbol={symbol} month={month} /> : <span />}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

const KINDS = { noted: "Ya apuntado", receivable: "Factura pendiente", subscription: "Suscripción", income: "Ingreso habitual", recurring: "Cargo recurrente", variable: "Resto de gastos" };

/** forecast_month: where the balance will stand at the end of the month, and what makes it up. */
function ForecastLines({ forecast, symbol }) {
  const sym = forecast.currency === "EUR" ? symbol : forecast.currency;
  return (
    <Section title={forecast.past ? "Saldo al cierre" : "Hasta fin de mes"} aside={forecast.projected_end_cents !== null && <b className={`num ${forecast.projected_end_cents < 0 ? "k-malo" : ""}`}>{formatCents(forecast.projected_end_cents, sym)}</b>}>
      {!forecast.past && <ul>
        {forecast.today_balance_cents !== null && <li className="h-dato k-par"><span>Hay ahora</span><span className="num">{formatCents(forecast.today_balance_cents, sym)}</span></li>}
        {forecast.lines.map((l, i) => (
          <li key={`${l.source}-${l.date}-${i}`} className="h-dato k-par">
            <span><span className="num k-dia">{l.kind === "variable" ? "" : dateShort(l.date)}</span>{l.path ? <a className="k-link" href={l.path} translate="no">{l.label}</a> : l.kind === "variable" ? KINDS.variable : <span translate="no">{l.label}</span>}
              {l.kind === "income" || l.kind === "receivable" ? <span className="k-t3"> {KINDS[l.kind].toLowerCase()}</span> : null}</span>
            <span className={`num ${l.amount_cents > 0 ? "income" : ""}`}>{formatCents(l.amount_cents, sym)}</span>
          </li>
        ))}
      </ul>}
      {forecast.overdue && (
        <details className="mt-2">
          <summary>Con las facturas atrasadas, <span className="num">{formatCents(forecast.overdue.projected_end_cents, sym)}</span></summary>
          <ul>{forecast.overdue.lines.map((line) => (
            <li key={line.source} className="h-dato k-par"><span><span className="num k-dia">{dateShort(line.date)}</span><a className="k-link" href={line.path} translate="no">{[line.label, line.reference].filter(Boolean).join(", ")}</a></span>
              <span className="num income">{formatCents(line.amount_cents, sym)}</span></li>))}</ul>
        </details>
      )}
      {forecast.other_currencies?.length > 0 && <p className="h-sub mt-2">{say(forecast.note_currencies, `Accounts in ${forecast.other_currencies.join(", ")} are not counted here.`)}</p>}
    </Section>
  );
}

const signed = (cents, symbol) => `${cents > 0 ? "+" : ""}${formatCents(cents, symbol)}`;

/** The month against the previous one (cut at the same day while the month is in progress) and the 3-month average. */
export function CompareCard({ data, symbol }) {
  const [all, setAll] = useState(false);
  if (!data) return null;
  const before = (c) => (data.in_progress ? c.previous_same_day : c.previous);
  const rows = data.categories.filter((c) => c.spent || c.previous || c.average).sort((a, b) => Math.abs(b.delta_previous) - Math.abs(a.delta_previous));
  const shown = all ? rows : rows.slice(0, 6);
  const ref = data.in_progress ? data.previous_same_day : data.previous;
  return (
    <Section title={data.in_progress ? `Frente a ${monthLabel(data.previous_month)}, al mismo día` : `Frente a ${monthLabel(data.previous_month)}`}>
      <div className="k-rueda-x"><table className="h-tabla">
        <thead><tr><th>Categoría</th><th className="r">Ahora</th><th className="r">Antes</th><th className="r">Cambio</th></tr></thead>
        <tbody>{shown.map((c) => (
          <tr key={c.id || "none"}><td translate={c.id ? "no" : undefined}>{c.name}</td><td className="r num">{formatCents(c.spent, symbol)}</td><td className="r num k-t2">{formatCents(before(c), symbol)}</td><td className="r num">{c.delta_previous ? signed(c.delta_previous, symbol) : "igual"}</td></tr>))}</tbody>
        <tfoot><tr><td>Todo</td><td className="r num">{formatCents(data.totals.expense, symbol)}</td><td className="r num">{formatCents(ref.expense, symbol)}</td><td className="r num">{signed(data.expense_delta_previous, symbol)}</td></tr></tfoot>
      </table></div>
      <div className="k-fila-c mt-2">{rows.length > 6 && <button type="button" className="h-btn h-btn-0 h-btn-s" onClick={() => setAll((v) => !v)}>{all ? "Ver menos" : `Ver las ${rows.length} categorías`}</button>}
        <span className="h-crece" /><span className="k-t2 num">Media de tres meses {formatCents(data.average.expense, symbol)}</span></div>
    </Section>
  );
}

const readMonth = () => { const m = new URLSearchParams(window.location.hash.split("?")[1] || "").get("month"); return /^\d{4}-\d{2}$/.test(m || "") ? m : thisMonth(); };

export default function Resumen() {
  const { settings, accounts, asked } = useApp();
  const symbol = settings?.currency_symbol || "€";
  const [month, setMonthState] = useState(readMonth);
  const [data, setData] = useState({});
  const [error, setError] = useState(null);
  const setMonth = useCallback((next) => { setMonthState(next); window.history.replaceState(window.history.state, "", next === thisMonth() ? "#/resumen" : `#/resumen?month=${next}`); }, []);
  useEffect(() => {
    const onHash = () => { if (/^#?\/?(resumen|$)/.test(window.location.hash)) setMonthState(readMonth()); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const [tick, setTick] = useState(0);   // bumped when the assistant finishes a turn
  useCopilotRefresh(() => setTick((t) => t + 1));
  useCopilotContext(() => ({ view: { month } }));
  useEffect(() => {
    let alive = true;
    const put = (key) => (value) => { if (alive) setData((d) => ({ ...(d.month === month ? d : {}), month, [key]: value })); };
    setError(null);
    Promise.all([api.summary(month), api.entries.list({ ...inMonth(month), limit: 8 })])
      .then(([s, r]) => { put("summary")(s); put("recent")(r.items); }).catch((e) => alive && setError(e.message));
    api.mail.spending(month).then(put("mail")).catch(() => {});
    api.forecastMonth(month).then(put("forecast")).catch(() => put("forecast")({ failed: true }));
    api.compare(month).then(put("compare")).catch(() => {});
    return () => { alive = false; };
  }, [month, tick]);

  const [cash, setCash] = useState(null);
  useEffect(() => { let alive = true; if (month === thisMonth()) api.cash.line({ days: 30 }).then((c) => alive && setCash(c)).catch(() => {}); else setCash(null); return () => { alive = false; }; }, [month, tick]);
  const { summary, recent = [], mail, forecast, compare } = data;
  const active = accounts.filter((a) => !a.archived);
  const unsaid = (a) => !!asked?.accounts.some((x) => x.id === a.id);       // nobody has said how much there is
  const unit = (currency) => (currency === "EUR" ? symbol : currency);
  const side = <SideGroup title="Cuentas" action={<a className="h-btn h-btn-0 h-btn-i h-btn-s" href="#/cuentas" aria-label="Ver las cuentas" title="Ver las cuentas"><Icon16 n="sigue" size={13} /></a>}>
    {active.map((a) => <SideRow key={a.id} own href={listOf({ from: "", account: a.id })} n={unsaid(a) ? "sin saldo" : formatCents(a.balance, unit(a.currency))} alert={a.balance < 0 && a.type !== "card" && !unsaid(a)}>{a.name}</SideRow>)}</SideGroup>;

  return (
    <Page title="Resumen" side={side} wide notice={cash?.missing_cents > 0 && <div className="h-aviso" role="status"><span className="h-crece num">{cash.short_from === cash.today ? "Ya faltan" : `El ${dateShort(cash.short_from)} faltan`} {formatCents(cash.missing_cents, unit(cash.currency))}</span><a className="h-btn h-btn-0 h-btn-s" href="#/prevision">Ver</a></div>} tools={<MonthPicker value={month} onChange={setMonth} />}
      actions={<button type="button" className="h-btn h-btn-1" aria-label="Apuntar" onClick={() => write("gasto")} disabled={!active.length}><Icon16 n="mas" /><span className="k-no-m">Apuntar</span></button>}>
      {error && <p className="h-error" role="alert">{error} <button type="button" className="k-link" onClick={() => setTick((t) => t + 1)}>Reintentar</button></p>}
      {!active.length && <Empty text="Empieza por una cuenta" action={<a href="#/cuentas" className="h-btn h-btn-1">Crear cuenta</a>} />}
      {cash?.asked && <AskMoney cash={cash} onSaved={() => setTick((n) => n + 1)} />}
      {summary && (
        <div className="k-cifras">
          <a href={listOf(inMonth(month))}><span>Gastos</span><b>{formatCents(summary.expense, symbol)}</b></a>
          <div><span>Ingresos</span><b className="income">{formatCents(summary.income, symbol)}</b></div>
          {!asked && <div><span>{summary.net < 0 ? "Falta" : "Queda"}</span><b className={summary.net < 0 ? "k-malo" : ""}>{formatCents(Math.abs(summary.net), symbol)}</b></div>}
          {summary.budget.total > 0 && <div><span>Del presupuesto</span><b>{Math.round((summary.budget.spent / summary.budget.total) * 100)} %</b></div>}
          {mail?.count > 0 && <a href="#/correo"><span>Leído del correo</span><b>{formatCents(mail.spent_cents, symbol)}</b></a>}
        </div>
      )}
      {summary && <div className="k-dos">
        <div>
          <Section title="En qué se va" aside={summary.budget.total > 0 && <span className="k-t2 num">{formatCents(summary.budget.spent, symbol)} de {formatCents(summary.budget.total, symbol)}</span>}>
            <BudgetBars lines={summary.categories} symbol={symbol} month={month} />
          </Section>
          <CompareCard data={compare} symbol={symbol} />
        </div>
        <div>
          {forecast?.ok && <ForecastLines forecast={forecast} symbol={symbol} />}
          {forecast?.failed && <Section title="Hasta fin de mes"><p role="alert">No se pudo calcular. <button type="button" className="k-link" onClick={() => setTick((t) => t + 1)}>Reintentar</button></p></Section>}
          {month === thisMonth() && <UpcomingFinances refreshToken={tick} />}
          <Section title="Lo último" aside={<a href={listOf(inMonth(month))} className="h-btn h-btn-0 h-btn-s">Ver todos</a>}>
            {recent.length ? <ul>{recent.map((e) => (
              <li key={e.id} data-hoard-thing={`hoard://ledger/tx/${e.id}`} data-hoard-type="expense" data-hoard-title={e.counterparty || "Movimiento"}>
                <a className="h-fila k-par" href={`#/movimientos?tx=${encodeURIComponent(e.id)}`}><span className="num k-dia">{dateShort(e.date)}</span><span className="h-crece" data-look="content" translate={e.counterparty ? "no" : undefined}>{e.counterparty || "Sin concepto"}</span>
                  <span className={`num ${e.amount_cents > 0 && !e.transfer_id ? "income" : ""}`}>{formatCents(e.amount_cents, symbol)}</span></a></li>))}</ul>
              : <Empty text="Todavía no hay movimientos este mes" />}
          </Section>
        </div>
      </div>}
    </Page>
  );
}
