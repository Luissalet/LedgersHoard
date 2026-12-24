import React, { useEffect, useState } from "react";
import { Section } from "./ui.jsx";
import { isEnglish, productRequest } from "../product-api.js";

export default function UpcomingFinances({ refreshToken }) {
  const en = isEnglish();
  const [agenda, setAgenda] = useState(null);
  const [status, setStatus] = useState("loading");
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let active = true;
    setStatus("loading");
    productRequest(`/api/agenda/upcoming?language=${en ? "en" : "es"}`)
      .then((result) => { if (active) { setAgenda(result); setStatus("ready"); } })
      .catch(() => { if (active) setStatus("error"); });
    return () => { active = false; };
  }, [en, refreshToken, attempt]);

  const date = new Intl.DateTimeFormat(en ? "en-GB" : "es-ES", { month: "short", day: "numeric", timeZone: "UTC" });
  const showDate = (day) => date.format(new Date(day));
  const title = en ? "Upcoming due dates" : "Próximos vencimientos";
  const items = agenda?.items || [];
  const visible = expanded ? items : items.slice(0, 4);

  return <Section title={title} className="mb-5" aside={agenda && <span className="help text-[13px]">
    {en ? "Through" : "Hasta"} <time dateTime={agenda.to}>{showDate(agenda.to)}</time>
  </span>}>
    {status === "loading" && !agenda && <p className="help" role="status">{en ? "Loading due dates…" : "Cargando vencimientos…"}</p>}
    {status === "error" && <p className="expense" role="alert">
      {en ? "Could not load the latest agenda." : "No se pudo actualizar la agenda."}{" "}
      <button className="btn-link" type="button" onClick={() => setAttempt((n) => n + 1)}>{en ? "Retry" : "Reintentar"}</button>
    </p>}
    {agenda && !items.length && status !== "error" && <p className="help">{en ? "No due dates in this period." : "No hay vencimientos en este periodo."}</p>}
    {visible.length > 0 && <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
      {visible.map((item) => <li className="grid gap-1 py-2 text-[13px] sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto] sm:items-baseline sm:gap-3" key={item.id}>
        <a className="btn-link min-w-0 break-words font-semibold" href={item.path} translate="no">{item.title}</a>
        <span className="help min-w-0 break-words">{item.detail}</span>
        <time className="help num" dateTime={item.start}>{item.start === agenda.from ? (en ? "Today" : "Hoy") : showDate(item.start)}</time>
      </li>)}
    </ul>}
    {items.length > 4 && <button className="btn btn-sm mt-2" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? (en ? "Show fewer" : "Mostrar menos") : (en ? `Show all (${items.length})` : `Ver todos (${items.length})`)}
    </button>}
  </Section>;
}
