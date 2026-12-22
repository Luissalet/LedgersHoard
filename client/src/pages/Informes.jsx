import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { Page, Section, MonthPicker, Empty } from "../components/ui.jsx";
import { SideGroup, SideRow } from "../components/Frame.jsx";
import { Icon16 } from "../components/kit.jsx";
import { MonthsChart, CategoryShare } from "../components/charts.jsx";
import CategoryTrend from "../components/CategoryTrend.jsx";
import { OddCharges, Recurring } from "../components/ReportEvidence.jsx";
import { useAddressParam } from "../components/FamilyArrival.jsx";
import { formatCents, monthEnd, monthLabel, thisMonth, addMonths } from "../format.js";
import { useCopilotContext, useCopilotRefresh } from "../copilot-hooks.js";

const VIEWS = { year: "El año", months: "Doce meses", category: "Una categoría", odd: "Fuera de lo normal", recurring: "Lo que se repite" };
const listOf = (from, to, extra) => `#/movimientos?${new URLSearchParams({ from, to, ...extra })}`;
const monthHref = (month, extra) => listOf(`${month}-01`, monthEnd(month), extra);
const openMonth = (month) => { window.location.hash = monthHref(month); };

function Year({ year, tick, symbol }) {
  const [currency, setCurrency] = useState("");
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useCopilotContext(() => ({ view: { annual_report_year: year, annual_report_currency: currency || report?.currency || null } }));
  useEffect(() => {
    let alive = true;
    setError("");
    api.year(year).then((r) => { if (alive) setReport(r); }).catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [year, tick, retry]);
  if (error) return <p className="h-error" role="alert">{error} <button type="button" className="k-link" onClick={() => setRetry((n) => n + 1)}>Reintentar</button></p>;
  if (!report) return <span className="h-carga" role="status">Cargando</span>;
  const all = report.currencies.length ? report.currencies : [report];
  const r = all.find((x) => x.currency === currency) || all.find((x) => x.currency === report.currency) || all[0];
  const unit = r.currency === "EUR" ? symbol : r.currency;
  const money = (cents) => formatCents(cents, unit);
  if (!r.movements) return <Empty text={`Nada apuntado en ${year}`} />;
  const income = r.by_category.filter((c) => c.earned_cents > 0), spent = r.by_category.filter((c) => c.spent_cents > 0);
  const categories = (list, key) => <ul>{list.map((c) => <li key={c.category_id || "none"}><a className="h-fila k-par" href={listOf(`${year}-01-01`, `${year}-12-31`, { category: c.category_id || "none" })}><span className="h-crece" translate={c.category_id ? "no" : undefined}>{c.category}</span><span className={`num ${key === "earned_cents" ? "income" : ""}`}>{money(c[key])}</span></a></li>)}</ul>;
  return (
    <>
      <div className="k-fila-c"><div className="k-cifras h-crece">
        <div><span>Gastos</span><b>{money(r.expense_cents)}</b></div><div><span>Ingresos</span><b className="income">{money(r.income_cents)}</b></div>
        <div><span>{r.net_cents < 0 ? "Falta" : "Queda"}</span><b className={r.net_cents < 0 ? "k-malo" : ""}>{money(Math.abs(r.net_cents))}</b></div>
        <div><span>Movimientos</span><b>{r.movements}</b></div></div>
        {all.length > 1 && <div className="h-seg" role="group" aria-label="Moneda">{all.map((x) => <button key={x.currency} type="button" aria-pressed={x === r} onClick={() => setCurrency(x.currency)}>{x.currency}</button>)}</div>}</div>
      <MonthsChart months={r.by_month.map((m) => ({ month: m.month, income: m.income_cents, expense: m.expense_cents, net: m.net_cents }))} symbol={unit} onPick={openMonth} />
      <div className="k-dos">
        <div><Section title="Mes a mes"><div className="k-rueda-x"><table className="h-tabla">
          <thead><tr><th>Mes</th><th className="r">Ingresos</th><th className="r">Gastos</th><th className="r">Queda</th></tr></thead>
          <tbody>{r.by_month.map((m) => <tr key={m.month}><td><a className="k-link" href={monthHref(m.month)}>{monthLabel(m.month).replace(` ${year}`, "")}</a></td><td className="r num income">{money(m.income_cents)}</td><td className="r num">{money(m.expense_cents)}</td><td className={`r num ${m.net_cents < 0 ? "k-malo" : ""}`}>{money(m.net_cents)}</td></tr>)}</tbody>
          <tfoot><tr><td>{year}</td><td className="r num">{money(r.income_cents)}</td><td className="r num">{money(r.expense_cents)}</td><td className="r num">{money(r.net_cents)}</td></tr></tfoot>
        </table></div></Section></div>
        <div>{spent.length > 0 && <Section title="En qué se fue">{categories(spent, "spent_cents")}</Section>}{income.length > 0 && <Section title="De dónde vino">{categories(income, "earned_cents")}</Section>}</div>
      </div>
    </>
  );
}

function Months({ month, tick, symbol }) {
  const { notify } = useApp();
  const [data, setData] = useState(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all([api.months(addMonths(month, -11), month), api.summary(month)]).then(([m, s]) => { if (alive) setData({ months: m.months, summary: s }); }).catch((e) => notify({ kind: "error", text: e.message }));
    return () => { alive = false; };
  }, [month, notify, tick]);
  if (!data) return <span className="h-carga" role="status">Cargando</span>;
  const { months, summary } = data;
  const sum = (key) => months.reduce((s, m) => s + m[key], 0), used = months.filter((m) => m.income || m.expense).length || 1;
  return (
    <>
      <div className="k-fila-c"><div className="k-cifras h-crece">
        <div><span>Gasto medio</span><b>{formatCents(Math.round(sum("expense") / used), symbol)}</b></div><div><span>Ingreso medio</span><b className="income">{formatCents(Math.round(sum("income") / used), symbol)}</b></div>
        <div><span>{sum("net") < 0 ? "Falta en el año" : "Queda en el año"}</span><b>{formatCents(Math.abs(sum("net")), symbol)}</b></div></div>
        <div className="h-seg" role="group" aria-label="Forma"><button type="button" aria-pressed={!table} onClick={() => setTable(false)}>Gráfico</button><button type="button" aria-pressed={table} onClick={() => setTable(true)}>Tabla</button></div></div>
      {table ? <div className="k-rueda-x"><table className="h-tabla">
        <thead><tr><th>Mes</th><th className="r">Ingresos</th><th className="r">Gastos</th><th className="r">Queda</th></tr></thead>
        <tbody>{months.map((m) => <tr key={m.month}><td><a className="k-link" href={monthHref(m.month)}>{monthLabel(m.month)}</a></td><td className="r num income">{formatCents(m.income, symbol)}</td><td className="r num">{formatCents(m.expense, symbol)}</td><td className={`r num ${m.net < 0 ? "k-malo" : ""}`}>{formatCents(m.net, symbol)}</td></tr>)}</tbody>
      </table></div> : <MonthsChart months={months} symbol={symbol} onPick={openMonth} />}
      <Section title={`En qué se fue ${monthLabel(month)}`}><CategoryShare lines={summary.categories.filter((l) => l.kind === "expense" || !l.id)} symbol={symbol} hrefOf={(l) => monthHref(month, { category: l.id || "none" })} /></Section>
    </>
  );
}

export default function Informes() {
  const { settings } = useApp();
  const symbol = settings?.currency_symbol || "€";
  const asked = useAddressParam("ver");
  const view = VIEWS[asked] ? asked : "year";
  const [month, setMonth] = useState(thisMonth());
  const [year, setYear] = useState(new Date().getFullYear());
  const [lines, setLines] = useState(null);
  const [tick, setTick] = useState(0);   // bumped when the assistant finishes a turn
  useCopilotRefresh(() => setTick((t) => t + 1));
  useCopilotContext(() => ({ view: { report: view, month } }));
  useEffect(() => { if (view === "category") api.summary(month).then((s) => setLines(s.categories)).catch(() => {}); }, [view, month]);
  const side = <SideGroup title="Informes">{Object.entries(VIEWS).map(([key, label]) => <SideRow key={key} href={`#/informes?ver=${key}`} here={key === view}>{label}</SideRow>)}</SideGroup>;
  const pick = view === "year" ? (
    <div className="k-mes"><button type="button" className="h-btn h-btn-0 h-btn-i" aria-label="Año anterior" onClick={() => setYear((y) => Math.max(1970, y - 1))}><Icon16 n="atras" /></button>
      <input className="h-campo num k-ano" type="number" min="1970" max="2200" aria-label="Año" value={year} onChange={(e) => { const n = Number(e.target.value); if (n >= 1970 && n <= 2200) setYear(n); }} />
      <button type="button" className="h-btn h-btn-0 h-btn-i" aria-label="Año siguiente" onClick={() => setYear((y) => Math.min(2200, y + 1))}><Icon16 n="sigue" /></button></div>
  ) : <MonthPicker value={month} onChange={setMonth} />;
  return (
    <Page title={VIEWS[view]} side={side} tools={pick}
      actions={<select className="h-sel k-solo-m" style={{ width: 150 }} aria-label="Informe" value={view} onChange={(e) => { window.location.hash = `#/informes?ver=${e.target.value}`; }}>{Object.entries(VIEWS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>}>
      {view === "year" && <Year year={year} tick={tick} symbol={symbol} />}
      {view === "months" && <Months month={month} tick={tick} symbol={symbol} />}
      {view === "category" && <CategoryTrend month={month} lines={lines} tick={tick} symbol={symbol} />}
      {view === "odd" && <OddCharges month={month} tick={tick} symbol={symbol} />}
      {view === "recurring" && <Recurring month={month} tick={tick} symbol={symbol} />}
    </Page>
  );
}
