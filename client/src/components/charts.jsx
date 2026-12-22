import React, { useState } from "react";
import { formatCents, monthLabel, monthShort } from "../format.js";

export const SERIES = { income: "var(--hoard-bien)", expense: "var(--hoard-tinta-2)" };

function niceMax(value) {
  if (value <= 0) return 100;
  const pow = 10 ** Math.floor(Math.log10(value));
  const n = value / pow;
  return ([1, 1.5, 2, 3, 4, 5, 6, 8].find((s) => n <= s) || 10) * pow;
}
const axis = (cents) => String(Math.round(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** Income and spending of each month, side by side; the figures of the month under the pointer stand above. */
export function MonthsChart({ months, symbol, onPick }) {
  const [hover, setHover] = useState(null);
  const width = 760, height = 230, left = 48, right = 4, top = 8, bottom = 24;
  const plotW = width - left - right, plotH = height - top - bottom;
  const max = niceMax(Math.max(...months.map((m) => Math.max(m.income, m.expense)), 1));
  const group = plotW / Math.max(months.length, 1);
  const bar = Math.max(4, Math.min(20, (group - 14) / 2));
  const y = (v) => top + plotH - (v / max) * plotH;
  const m = months[hover ?? months.length - 1];
  return (
    <figure className="m-0">
      <figcaption className="k-leyenda num">
        <b>{m ? monthLabel(m.month) : ""}</b>
        <span><i style={{ background: SERIES.income }} />Ingresos {formatCents(m?.income || 0, symbol)}</span>
        <span><i style={{ background: SERIES.expense }} />Gastos {formatCents(m?.expense || 0, symbol)}</span>
        <span className={m?.net < 0 ? "k-malo" : ""}>{m?.net < 0 ? "Falta" : "Queda"} {formatCents(Math.abs(m?.net || 0), symbol)}</span>
      </figcaption>
      <div className="k-rueda-x">
        <svg viewBox={`0 0 ${width} ${height}`} className="k-meses" role="img" aria-label="Ingresos y gastos por mes" onMouseLeave={() => setHover(null)}>
          {[0, 0.5, 1].map((t) => <g key={t}><line x1={left} x2={width - right} y1={y(t * max)} y2={y(t * max)} stroke="var(--hoard-linea)" /><text x={left - 8} y={y(t * max) + 4} textAnchor="end">{axis(t * max)}</text></g>)}
          {months.map((item, i) => {
            const cx = left + group * i + group / 2;
            return (
              <g key={item.month} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => onPick?.(item.month)} tabIndex={0} role={onPick ? "link" : undefined} style={onPick ? { cursor: "pointer" } : undefined}
                onKeyDown={(e) => { if (e.key === "Enter") onPick?.(item.month); }} aria-label={`${monthShort(item.month)}: ingresos ${formatCents(item.income, symbol)}, gastos ${formatCents(item.expense, symbol)}`}>
                <rect x={left + group * i} y={top} width={group} height={plotH + bottom} fill={hover === i ? "var(--hoard-pasar)" : "transparent"} />
                <rect x={cx - bar - 1} y={y(item.income)} width={bar} height={Math.max(0, y(0) - y(item.income))} fill={SERIES.income} rx="1" />
                <rect x={cx + 1} y={y(item.expense)} width={bar} height={Math.max(0, y(0) - y(item.expense))} fill={SERIES.expense} rx="1" />
                <text x={cx} y={height - 7} textAnchor="middle">{monthShort(item.month).split(" ")[0]}</text>
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}

/** How the spending of a month is shared out: one strip and, under it, each category with its part. */
export function CategoryShare({ lines, symbol, hrefOf }) {
  const [hover, setHover] = useState(null);
  const all = [...lines].filter((l) => l.spent > 0).sort((a, b) => b.spent - a.spent);
  const total = all.reduce((s, l) => s + l.spent, 0);
  if (!total) return <p className="k-t2">Sin gastos en este mes.</p>;
  return (
    <div onMouseLeave={() => setHover(null)}>
      <div className="k-reparto" role="img" aria-label="Reparto del gasto por categoría">
        {all.map((l) => <span key={l.id || "none"} style={{ flexGrow: l.spent, background: l.color || "var(--hoard-tinta-off)", opacity: hover && hover !== (l.id || "none") ? 0.35 : 1 }} onMouseEnter={() => setHover(l.id || "none")} />)}
      </div>
      <ul className="k-dos-col">{all.map((l) => (
        <li key={l.id || "none"} onMouseEnter={() => setHover(l.id || "none")}>
          <a className="h-fila k-par" href={hrefOf(l)}><i className="k-punto" data-look="data" style={{ background: l.color || "var(--hoard-tinta-off)" }} /><span className="h-crece" translate={l.id ? "no" : undefined}>{l.name}</span>
            <span className="num k-t3">{Math.round((l.spent / total) * 100)} %</span><span className="num" style={{ minWidth: 86, textAlign: "right" }}>{formatCents(l.spent, symbol)}</span></a>
        </li>))}</ul>
    </div>
  );
}
