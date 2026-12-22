import React, { useEffect, useMemo, useRef, useState } from "react";
import { dateShort, formatCents, monthLabel } from "../format.js";

const L = 54, R = 4, T = 14, B = 24;

function scale(low, high) {
  const span = Math.max(high - low, 1000), pow = 10 ** Math.floor(Math.log10(span / 3)), step = [1, 2, 2.5, 5, 10].map((n) => n * pow).find((n) => span / n <= 4) || pow * 10;
  const from = Math.floor(low / step) * step, to = Math.ceil(high / step) * step, ticks = [];
  for (let v = from; v <= to + 1; v += step) ticks.push(v);
  return { from, to, ticks };
}
const short = (cents) => String(Math.round(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** The money of each day as a line of steps: what goes under the cushion is in red, and the day under the pointer says what moves it. */
export default function CashChart({ cash, unit, day, onDay }) {
  const svg = useRef(null);
  const [hover, setHover] = useState(null);
  const [W, setW] = useState(900);
  const H = W < 600 ? 190 : 250;
  useEffect(() => {
    const box = svg.current?.parentElement;
    if (!box) return undefined;
    const watch = new ResizeObserver(() => setW(Math.max(280, Math.round(box.clientWidth))));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  const { days, cushion_cents: cushion, without } = cash;
  const at = hover ?? (day ? days.findIndex((d) => d.date === day) : -1);
  const { path, area, other, y, x, ticks, months } = useMemo(() => {
    const all = [...days, ...(without?.days || [])].map((d) => d.cents);
    const s = scale(Math.min(0, cushion, ...all), Math.max(...all, cushion));
    const px = (i) => L + (i / Math.max(1, days.length - 1)) * (W - L - R), py = (v) => T + (1 - (v - s.from) / (s.to - s.from || 1)) * (H - T - B);
    const steps = (line) => line.map((d, i) => (i ? `H${px(i).toFixed(1)}V${py(d.cents).toFixed(1)}` : `M${px(0)},${py(d.cents).toFixed(1)}`)).join("");
    const line = steps(days);
    return { path: line, area: `${line}V${py(Math.max(s.from, 0))}H${px(0)}Z`, other: without ? steps(without.days) : "", x: px, y: py, ticks: s.ticks, months: days.map((d, i) => [d.date, i]).filter(([d, i]) => d.endsWith("-01") || i === 0) };
  }, [days, without, cushion, W, H]);
  const low = days.findIndex((d) => d.date === cash.lowest.date);
  const shown = days[at >= 0 ? at : low];
  const moves = cash.events.filter((e) => e.date === shown.date);
  const pick = (event) => {
    const box = svg.current.getBoundingClientRect(), px = ((event.clientX - box.left) / box.width) * W;
    setHover(Math.max(0, Math.min(days.length - 1, Math.round(((px - L) / (W - L - R)) * (days.length - 1)))));
  };
  const onKey = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, PageDown: 7, PageUp: -7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = Math.max(0, Math.min(days.length - 1, (at >= 0 ? at : low) + step));
    setHover(null); onDay(days[i].date);
  };
  const red = y(cushion);
  return (
    <figure className="k-caja" tabIndex={0} role="group" aria-label="El dinero de cada día" onKeyDown={onKey}>
      <figcaption className="k-leyenda num" aria-live="polite">
        <b>{shown.date === cash.today ? "Hoy" : dateShort(shown.date)}</b><b className={shown.cents < cushion ? "k-malo" : ""}>{formatCents(shown.cents, unit)}</b>
        {without && <span className="k-t2">sin el escenario {formatCents(without.days[at >= 0 ? at : low].cents, unit)}</span>}
        <span className="k-corta h-crece">{moves.map((m) => <span key={`${m.source}-${m.date}`}><span translate="no">{m.label}</span> <span className={m.amount_cents > 0 ? "income" : "k-t2"}>{formatCents(m.amount_cents, unit)}</span>{"  "}</span>)}</span>
      </figcaption>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} width={W} height={H} onPointerMove={pick} onPointerLeave={() => setHover(null)} onClick={() => hover !== null && onDay(days[hover].date)} aria-hidden="true">
        <defs><clipPath id="k-rojo"><rect x="0" y={red} width={W} height={Math.max(0, H - red)} /></clipPath></defs>
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--hoard-tinta-off)" : "var(--hoard-linea-suave)"} /><text x={L - 8} y={y(v) + 4} textAnchor="end">{short(v)}</text></g>)}
        {months.map(([date, i]) => i > 0 && <g key={date}><line x1={x(i)} x2={x(i)} y1={T} y2={H - B} stroke="var(--hoard-linea-suave)" /><text x={x(i) + 4} y={H - 8}>{monthLabel(date.slice(0, 7)).split(" ")[0]}</text></g>)}
        <path d={area} fill="var(--hoard-pasar)" />
        {other && <path d={other} fill="none" stroke="var(--hoard-tinta-off)" strokeDasharray="4 4" />}
        <path d={path} fill="none" stroke={without ? "var(--hoard-acento)" : "var(--hoard-tinta-2)"} strokeWidth="1.8" />
        <path d={path} fill="none" stroke="var(--hoard-peligro)" strokeWidth="2.4" clipPath="url(#k-rojo)" />
        {cushion > 0 && <><line x1={L} x2={W - R} y1={red} y2={red} stroke="var(--hoard-peligro)" strokeDasharray="2 4" /><text x={W - R} y={days.at(-1).cents > cushion ? red + 14 : red - 6} textAnchor="end">Colchón</text></>}
        <circle cx={x(low)} cy={y(days[low].cents)} r="4" fill={days[low].cents < cushion ? "var(--hoard-peligro)" : "var(--hoard-tinta)"} />
        {at >= 0 && <><line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="var(--hoard-tinta-3)" /><circle cx={x(at)} cy={y(days[at].cents)} r="3.500" fill="var(--hoard-tinta)" /></>}
      </svg>
    </figure>
  );
}
