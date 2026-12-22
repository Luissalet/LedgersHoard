import React, { useEffect, useState } from "react";
import { Section } from "./ui.jsx";
import { english } from "../i18n.js";
import { dateShort } from "../format.js";
import { productRequest } from "../product-api.js";

/** What falls due in the next two weeks. */
export default function UpcomingFinances({ refreshToken }) {
  const [agenda, setAgenda] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    productRequest(`/api/agenda/upcoming?language=${english() ? "en" : "es"}`)
      .then((result) => { if (active) setAgenda(result); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [refreshToken, attempt]);
  const items = agenda?.items || [];
  if (!failed && !items.length) return null;
  return (
    <Section title="Próximos vencimientos">
      {failed && <p role="alert">No se pudo leer la agenda. <button className="k-link" type="button" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button></p>}
      <ul>{(all ? items : items.slice(0, 5)).map((item) => (
        <li key={item.id} className="h-dato k-par">
          <span><time className="num k-dia" dateTime={item.start}>{item.start === agenda.from ? "hoy" : dateShort(item.start)}</time><a className="k-link" href={item.path} translate="no">{item.title}</a></span>
          <span className="num k-t2" translate="no">{item.detail}</span>
        </li>))}</ul>
      {items.length > 5 && <button className="h-btn h-btn-0 h-btn-s mt-1" type="button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Ver menos" : `Ver los ${items.length}`}</button>}
    </Section>
  );
}
