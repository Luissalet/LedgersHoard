import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { dateLabel, formatCents } from "../format.js";
import BalanceCheck from "./BalanceCheck.jsx";
import FamilyArrival, { addressTarget, familyLanguage } from "./FamilyArrival.jsx";
import { Empty, Page, Section } from "./ui.jsx";

export default function ImportBatch({ id }) {
  const en = familyLanguage() === "en";
  const [detail, setDetail] = useState(null);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    api.imports.get(id, offset).then((page) => {
      if (current) setDetail((previous) => ({
        ...page, movements: offset ? [...previous.movements, ...page.movements] : page.movements,
      }));
    }).catch((failure) => {
      if (current) setError(failure);
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [id, offset, attempt]);

  const batch = detail?.batch;
  const statement = detail?.statement;
  const title = batch && (batch.filename || (en ? "Pasted statement" : "Extracto pegado"));
  const outcomes = en ? { added: "Added", mail: "Matched to mail", manual: "Matched to a manual entry" }
    : { added: "Añadido", mail: "Casado con el correo", manual: "Casado con lo apuntado a mano" };
  return <Page title={en ? "Imported statement" : "Extracto importado"}>
    <FamilyArrival id={id} title={title} uri={batch?.uri} list="#/importar" ready={!!batch || error?.status === 404} />
    {batch && <div {...addressTarget(batch.id)}>
      <Section title={title}>
        <p className="help mb-3">{batch.rows_total} {en ? "rows" : "filas"} · {batch.rows_added} {en ? "added" : "añadidas"} · {batch.rows_skipped} {en ? "skipped" : "omitidas"}</p>
        {statement && <details className="mb-3">
          <summary className="btn-link mb-2 cursor-pointer">{en ? "Check closing balance" : "Cuadrar saldo del extracto"}</summary>
          <BalanceCheck accounts={[{ id: statement.account_id, name: statement.account_name, currency: statement.currency }]}
            at={statement.at} from={statement.from} statementCents={statement.statement_cents} editDate />
        </details>}
        {detail.movements.length ? <ul className="divide-y divide-[var(--line)]">
          {detail.movements.map((item) => <li key={item.position} className="flex flex-wrap justify-between gap-2 py-2 text-[13px]">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              {item.path ? <a href={item.path} className="btn-link font-semibold">
                {item.counterparty || (en ? "Open movement" : "Abrir movimiento")}
              </a> : <span>{en ? "Deleted movement" : "Movimiento eliminado"}</span>}
              <p className="help">{outcomes[item.outcome]}{item.date && ` · ${dateLabel(item.date)}`}</p>
            </div>
            {item.path && <span className="num">{formatCents(item.amount_cents, item.currency === "EUR" ? "€" : item.currency)}</span>}
          </li>)}
        </ul> : <Empty text={en ? "This batch has no linked movements." : "Este lote no tiene movimientos asociados."} />}
        {detail.next_offset !== null && !loading && !error && <button className="btn btn-sm mt-3" type="button" onClick={() => setOffset(detail.next_offset)}>
          {en ? "Load more" : "Cargar más"}
        </button>}
      </Section>
    </div>}
    {loading && <p className="help mt-3" role="status">{en ? "Loading the batch…" : "Cargando el lote…"}</p>}
    {error && error.status !== 404 && <p className="help mt-3" role="alert">
      {en ? "The batch could not be loaded." : "No se pudo cargar el lote."}{" "}
      <button type="button" className="btn-link" onClick={() => setAttempt((n) => n + 1)}>{en ? "Retry" : "Reintentar"}</button>
    </p>}
  </Page>;
}
