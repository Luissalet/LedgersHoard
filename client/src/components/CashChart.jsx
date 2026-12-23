import React, { useEffect, useMemo, useRef, useState } from "react";
import { dateLabel, formatCents, monthShort } from "../format.js";
import { isEnglish } from "../product-api.js";

const L = 58, R = 8, T = 10, B = 24;

function scale(low, high) {
  const span = Math.max(high - low, 1000), pow = 10 ** Math.floor(Math.log10(span / 3));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * pow).find((n) => span / n <= 4) || pow * 10;
  const from = Math.floor(low / step) * step, to = Math.ceil(high / step) * step, ticks = [];
  for (let v = from; v <= to + 1; v += step) ticks.push(v);
  return { from, to, ticks };
}

/** The money of each day as a line of steps: what goes under the cushion is in red. A click picks a day. */
export default function CashChart({ cash, unit, day, onDay }) {
  const box = useRef(null);
  const [hover, setHover] = useState(null);
  const [W, setW] = useState(800);
  const H = W < 560 ? 180 : 230;
  useEffect(() => {
    const watch = new ResizeObserver(() => box.current && setW(Math.max(260, Math.round(box.current.clientWidth))));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const en = isEnglish();
  const { days, cushion_cents: cushion, without } = cash;
  const { path, other, x, y, ticks, months } = useMemo(() => {
    const all = [...days, ...(without?.days || [])].map((d) => d.cents);
    const s = scale(Math.min(0, cushion, ...all), Math.max(cushion, ...all));
    const px = (i) => L + (i / Math.max(1, days.length - 1)) * (W - L - R);
    const py = (v) => T + (1 - (v - s.from) / (s.to - s.from || 1)) * (H - T - B);
    const steps = (line) => line.map((d, i) => (i ? `H${px(i).toFixed(1)}V${py(d.cents).toFixed(1)}` : `M${px(0)},${py(d.cents).toFixed(1)}`)).join("");
    const every = Math.ceil(days.length / (W < 560 ? 120 : 250));
    const starts = days.map((d, i) => [d.date, i]).filter(([d, i]) => i > 0 && d.endsWith("-01")).filter((_, n) => n % every === 0);
    return { path: steps(days), other: without ? steps(without.days) : "", x: px, y: py, ticks: s.ticks, months: starts };
  }, [days, without, cushion, W, H]);
  const picked = day ? days.findIndex((d) => d.date === day) : -1;
  const low = days.findIndex((d) => d.date === cash.lowest.date);
  const at = hover ?? (picked >= 0 ? picked : low);
  const shown = days[at];
  const indexAt = (event) => {
    const rect = event.currentTarget.getBoundingClientRect(), px = ((event.clientX - rect.left) / rect.width) * W;
    return Math.max(0, Math.min(days.length - 1, Math.round(((px - L) / (W - L - R)) * (days.length - 1))));
  };
  const red = y(cushion);
  return (
    <figure className="m-0 min-w-0" ref={box}>
      <figcaption className="help num mb-1" aria-live="polite">
        {dateLabel(shown.date)} · <strong>{formatCents(shown.cents, unit)}</strong>
        {without && <span> · {en ? "without the scenario" : "sin el escenario"} {formatCents(without.days[at].cents, unit)}</span>}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={en ? "Money of each day" : "El dinero de cada día"}
        onPointerMove={(e) => setHover(indexAt(e))} onPointerLeave={() => setHover(null)} onClick={(e) => onDay(days[indexAt(e)].date)} style={{ cursor: "pointer", fontSize: 11 }}>
        <defs><clipPath id="cash-under"><rect x="0" y={red} width={W} height={Math.max(0, H - red)} /></clipPath></defs>
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fill="var(--muted)">{formatCents(v, "").replace(/,00\s*$/, "")}</text></g>)}
        {months.map(([date, i]) => <text key={date} x={x(i)} y={H - 7} fill="var(--muted)">{monthShort(date.slice(0, 7))}</text>)}
        {other && <path d={other} fill="none" stroke="var(--muted)" strokeDasharray="4 4" />}
        <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2" />
        <path d={path} fill="none" stroke="var(--danger-ink)" strokeWidth="2.5" clipPath="url(#cash-under)" />
        {cushion > 0 && <line x1={L} x2={W - R} y1={red} y2={red} stroke="var(--danger-ink)" strokeDasharray="2 4" />}
        <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="var(--muted)" strokeOpacity="0.5" />
        <circle cx={x(at)} cy={y(shown.cents)} r="3.5" fill="var(--ink)" />
      </svg>
    </figure>
  );
}
