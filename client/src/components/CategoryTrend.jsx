import React, { useEffect, useState } from "react";
import { productRequest, isEnglish } from "../product-api.js";
import { useApp } from "../App.jsx";
import { useCopilotContext } from "../copilot-hooks.js";
import { formatCents, monthShort } from "../format.js";
import { Section } from "./ui.jsx";
import { SERIES } from "./charts.jsx";

const KEY = "ledger-trend-category";
const lastDay = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
const saved = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };

/** One category over twelve months: a bar per month, a mark for the same month of the year before and the merchants behind it. */
export default function CategoryTrend({ month, lines, tick, symbol }) {
  const en = isEnglish();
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
    <Section title={en ? "One category, twelve months" : "Una categoría en doce meses"} className="mt-4" aside={
      <select className="field field-sm" style={{ maxWidth: 220 }} aria-label={en ? "Category" : "Categoría"} value={chosen} onChange={(event) => pick(event.target.value)}>
        {options.map((category) => <option key={category.id} value={category.id} translate="no">{category.name}</option>)}
      </select>}>
      {failed && <p className="expense" role="alert">{en ? "Could not load this category." : "No se pudo cargar esta categoría."}</p>}
      {trend && <>
        <ol className="space-y-1.5" aria-label={en ? `Monthly spending on ${trend.category.name}` : `Gasto mensual en ${trend.category.name}`}>
          {trend.months.map((item) => (
            <li key={item.month} className="grid items-center gap-x-3 text-[13px]" style={{ gridTemplateColumns: "4.2rem minmax(0,1fr) 6.2rem" }}>
              <a className="btn-link text-left" href={`#/movimientos?category=${encodeURIComponent(trend.category.id)}&from=${item.month}-01&to=${item.month}-${lastDay(item.month)}`}>{monthShort(item.month)}</a>
              <span className="relative block h-4 rounded" style={{ background: "var(--soft)" }}>
                <span className="absolute inset-y-0 left-0 rounded" style={{ width: `${Math.max(0, (item.spent_cents / top) * 100)}%`, background: trend.category.color || SERIES.expense }} />
                {item.year_before_cents > 0 && <span className="absolute -inset-y-0.5 w-0.5" style={{ left: `${(item.year_before_cents / top) * 100}%`, background: "var(--ink)" }}
                  title={`${en ? "A year before" : "Un año antes"}: ${formatCents(item.year_before_cents, unit)}`} />}
              </span>
              <span className="num text-right">{formatCents(item.spent_cents, unit)}</span>
            </li>
          ))}
        </ol>
        {trend.months.some((item) => item.year_before_cents > 0) && <p className="help mt-2">{en ? "The thin line marks the same month of the year before." : "La línea fina marca el mismo mes del año anterior."}</p>}
        <p className="num mt-3 text-[13px]">{en
          ? `Total ${formatCents(trend.total_cents, unit)}${trend.average_cents ? ` · average of whole months ${formatCents(trend.average_cents, unit)}` : ""}`
          : `Total ${formatCents(trend.total_cents, unit)}${trend.average_cents ? ` · media de los meses completos ${formatCents(trend.average_cents, unit)}` : ""}`}</p>
        {trend.merchants.length > 0 && <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]" aria-label={en ? "Main merchants" : "Principales comercios"}>
          {trend.merchants.map((item) => <li key={item.merchant}>{item.merchant} <span className="num help">{formatCents(item.spent_cents, unit)} · {item.count}</span></li>)}
        </ul>}
      </>}
    </Section>
  );
}
