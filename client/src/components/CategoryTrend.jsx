import React, { useEffect, useState } from "react";
import { productRequest } from "../product-api.js";
import { useApp } from "../context.js";
import { useCopilotContext } from "../copilot-hooks.js";
import { formatCents, monthShort } from "../format.js";
import { SERIES } from "./charts.jsx";

const KEY = "ledger-trend-category";
const lastDay = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
const saved = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };

/** One category over twelve months: a bar per month, a mark for the same month of the year before and the merchants behind it. */
export default function CategoryTrend({ month, lines, tick, symbol }) {
  const { categories } = useApp();
  const [picked, setPicked] = useState(saved);
  const [trend, setTrend] = useState(null);
  const [failed, setFailed] = useState(false);
  const options = (categories || []).filter((category) => category.kind === "expense" && !category.archived);
  const biggest = [...(lines || [])].filter((line) => line.id && line.kind === "expense").sort((a, b) => b.spent - a.spent)[0]?.id;
  const chosen = options.some((category) => category.id === picked) ? picked : biggest || options[0]?.id || "";

  useEffect(() => {
    if (!chosen) return undefined;
    let alive = true;
    setFailed(false);
    productRequest(`/api/reports/category?category_id=${encodeURIComponent(chosen)}&to=${month}`)
      .then((answer) => { if (alive) setTrend(answer); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [chosen, month, tick]);

  useCopilotContext(() => (trend ? { view: { category_trend: {
    category_id: trend.category.id, category: trend.category.name, currency: trend.currency, average_cents: trend.average_cents,
    months: trend.months.map(({ month: at, spent_cents }) => [at, spent_cents]), verdict: trend.verdict,
  } } } : null));

  if (!options.length) return null;
  const pick = (value) => { setPicked(value); try { localStorage.setItem(KEY, value); } catch { /* the choice is only a convenience */ } };
  const unit = trend?.currency && trend.currency !== "EUR" ? trend.currency : symbol;
  const top = Math.max(1, ...(trend?.months || []).flatMap((item) => [item.spent_cents, item.year_before_cents]));
  return (
    <>
      <div className="k-cab"><h2 className="k-sr">Una categoría, mes a mes</h2>
        <select className="h-sel" style={{ width: 200 }} aria-label="Categoría" value={chosen} onChange={(event) => pick(event.target.value)}>
          {options.map((category) => <option key={category.id} value={category.id} translate="no">{category.name}</option>)}
        </select></div>
      {failed && <p className="h-error" role="alert">No se pudo leer esta categoría.</p>}
      {trend && <>
        <div className="k-cifras"><div><span>En doce meses</span><b>{formatCents(trend.total_cents, unit)}</b></div>{trend.average_cents > 0 && <div><span>Media al mes</span><b>{formatCents(trend.average_cents, unit)}</b></div>}</div>
        <ol className="k-tendencia" aria-label={`Gasto mensual en ${trend.category.name}`}>
          {trend.months.map((item) => (
            <li key={item.month}><a href={`#/movimientos?${new URLSearchParams({ category: trend.category.id, from: `${item.month}-01`, to: `${item.month}-${lastDay(item.month)}` })}`}>
              <span className="k-t2">{monthShort(item.month)}</span>
              <span className="k-gasto"><span style={{ width: `${Math.max(0, (item.spent_cents / top) * 100)}%`, background: trend.category.color || SERIES.expense }} />
                {item.year_before_cents > 0 && <i style={{ left: `${(item.year_before_cents / top) * 100}%` }} title={`Un año antes: ${formatCents(item.year_before_cents, unit)}`} />}</span>
              <span className="num">{formatCents(item.spent_cents, unit)}</span></a></li>
          ))}
        </ol>
        {trend.merchants.length > 0 && <div className="k-bloque"><header className="k-cab"><h2>Dónde</h2></header>
          <ul>{trend.merchants.map((item) => <li key={item.merchant} className="h-dato k-par"><span translate="no">{item.merchant}</span><span className="num"><span className="k-t3">{item.count === 1 ? "1 vez" : `${item.count} veces`} </span> {formatCents(item.spent_cents, unit)}</span></li>)}</ul></div>}
      </>}
    </>
  );
}
