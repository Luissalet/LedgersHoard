import React from "react";
import { FamilyAnchor } from "./FamilyLinks.jsx";
import { isEnglish } from "../product-api.js";

export default function StatementEvidence({ result, money }) {
  const en = isEnglish();
  const date = new Intl.DateTimeFormat(en ? "en-GB" : "es-ES", { dateStyle: "medium", timeZone: "UTC" });
  return <section className="space-y-2">
    <h4 className="font-semibold">{en ? "Supporting documents for this period" : "Justificantes del periodo"}</h4>
    {result.evidence.length ? <ul className="space-y-2 text-[13px]">
      {result.evidence.map((entry) => <li className="border-t py-2" style={{ borderColor: "var(--line)" }} key={entry.id}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <div className="min-w-0 break-words">
            <strong>{entry.counterparty || (en ? "Movement" : "Movimiento")}</strong>
            <time className="help ml-2" dateTime={entry.date}>{date.format(new Date(entry.date))}</time>
          </div>
          <span className="num">{money(entry.amount_cents)}</span>
        </div>
        <div className="mt-1 flex flex-wrap gap-2">
          {entry.docs.map((doc) => <FamilyAnchor className="btn btn-sm min-w-0 whitespace-normal [overflow-wrap:anywhere]" key={doc.ref} uri={doc.ref}>
            {doc.label || (en ? "Open supporting document" : "Abrir justificante")}
          </FamilyAnchor>)}
        </div>
      </li>)}
    </ul> : <p className="help">{en ? "No supporting documents are linked in this period." : "No hay justificantes vinculados en este periodo."}</p>}
    {result.more_evidence && <p className="help">{en ? "Open the movements list to see more supporting documents." : "Abre el listado de movimientos para ver más justificantes."}</p>}
  </section>;
}
