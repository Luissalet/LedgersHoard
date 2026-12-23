import React, { useEffect, useState } from "react";
import FamilyArrival, { addressTarget, useAddressParam } from "./FamilyArrival.jsx";
import { StatementResult } from "./BalanceCheck.jsx";
import MovementDataset from "./MovementDataset.jsx";
import StatementDocumentReview from "./StatementDocumentReview.jsx";
import { isEnglish, productRequest } from "../product-api.js";
import { useCopilotRefresh } from "../copilot-hooks.js";

const PATH = "/api/statement-closings";

export default function StatementClosings({ version }) {
  const en = isEnglish();
  const id = useAddressParam("statement");
  const historyRequested = useAddressParam("closings");
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useCopilotRefresh(() => setAttempt((n) => n + 1));
  useEffect(() => { if (historyRequested) setOpen(true); }, [historyRequested]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setError(false);
    productRequest(PATH).then(({ closings }) => { if (active) setItems(closings); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [open, version, attempt]);
  useEffect(() => {
    if (!id) return;
    let active = true;
    setDetail((current) => current?.id === id && current.closing ? current : { id, state: "loading" });
    productRequest(`${PATH}/${encodeURIComponent(id)}`)
      .then((closing) => { if (active) setDetail({ id, state: "ready", closing }); })
      .catch((failure) => { if (active) setDetail({ id, state: failure.status === 404 ? "missing" : "error" }); });
    return () => { active = false; };
  }, [id, version, attempt]);

  const selected = id && detail?.id === id ? detail : null;
  const closing = selected?.closing;
  const name = en ? "Statement closings" : "Cierres de extractos";
  const retry = en ? "Retry" : "Reintentar";
  const formatDate = (at) => new Intl.DateTimeFormat(en ? "en-GB" : "es-ES", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(at));
  const money = (cents, currency) => new Intl.NumberFormat(en ? "en-GB" : "es-ES", { style: "currency", currency }).format(cents / 100);
  const reload = () => setAttempt((n) => n + 1);

  return <>
    <FamilyArrival id={id ? "statement-" + id : ""} title={closing ? `${closing.account_name} · ${formatDate(closing.at)}` : null}
      ready={selected?.state === "missing" || selected?.state === "ready"} list="#/cuentas?closings=1" uri={closing?.uri} />
    {id && (!selected || selected.state === "loading") && <p className="help mb-3" role="status">{en ? "Loading statement…" : "Cargando cierre…"}</p>}
    {selected?.state === "error" && <p className="expense mb-3" role="alert">{en ? "Could not load the closing." : "No se pudo cargar el cierre."} <button type="button" className="btn-link" onClick={reload}>{retry}</button></p>}
    {closing && <article data-hoard-thing={`hoard://ledger/statement-close/${closing.id}`} data-hoard-type="data" data-hoard-title={closing.account_name} {...addressTarget("statement-" + closing.id)} className="panel mb-4 space-y-3">
      <h2 className="text-[17px] font-semibold">{closing.account_name} · {formatDate(closing.at)}</h2>
      <p className="help text-[13px]">{en ? "Saved difference" : "Diferencia al guardar"} · {money(closing.saved_difference_cents, closing.currency)}</p>
      {closing.comparison ? <StatementResult result={closing.comparison}>
        <a className="btn" href={closing.csv_path} download>{en ? "Download period CSV" : "Descargar CSV del periodo"}</a>
      </StatementResult> : <div className="space-y-2">
        <p className="help">{en ? "The account currency has changed since this closing." : "La moneda de la cuenta ha cambiado desde este cierre."}</p>
        <a className="btn" href={closing.csv_path} download>{en ? "Download period CSV" : "Descargar CSV del periodo"}</a>
      </div>}
      <StatementDocumentReview key={`review-${closing.id}`} closingId={closing.id} currency={closing.current_currency} onChanged={reload} />
      <MovementDataset key={closing.id} statementId={closing.id} />
    </article>}
    <details className="panel mb-4" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">{name}</summary>
      <div className="mt-3 space-y-2">
        {error && <p className="expense" role="alert">{en ? "Could not load closings." : "No se pudo cargar el historial."} <button type="button" className="btn-link" onClick={reload}>{retry}</button></p>}
        {open && !items && !error && <p className="help" role="status">{en ? "Loading closings…" : "Cargando cierres…"}</p>}
        {items?.length === 0 && <p className="help">{en ? "Save a closing after comparing a statement." : "Guarda un cierre después de cuadrar un extracto."}</p>}
        {items && <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
          {items.map((item) => <li data-hoard-thing={`hoard://ledger/statement-close/${item.id}`} data-hoard-type="data" data-hoard-title={item.account_name} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-[13px]" key={item.id}>
            <a className="btn-link min-w-0 break-words" href={item.closing_path}>{item.account_name} · {formatDate(item.at)}</a>
            <span className="num">{en ? "Saved difference" : "Diferencia al guardar"} · {money(item.saved_difference_cents, item.currency)}</span>
          </li>)}
        </ul>}
      </div>
    </details>
  </>;
}
