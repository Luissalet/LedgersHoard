import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { dateShort, formatCents, monthLabel } from "../format.js";
import { useCopilotContext } from "../copilot-hooks.js";
import { Empty } from "./ui.jsx";

const KINDS = { duplicate: "Parece cobrado dos veces", amount_spike: "Muy por encima de lo habitual", extra_charge: "Un cobro de más este mes", new_merchant_large: "Primer cobro, y grande" };
const entryLink = (id) => `#/movimientos?tx=${encodeURIComponent(id)}`;
const money = (cents, currency, symbol) => formatCents(cents, currency === "EUR" ? symbol : currency);

export function EvidenceLinks({ item, symbol }) {
  if (!item.evidence.length) return null;
  return (
    <details>
      <summary className="k-t2">{item.evidence.length === 1 ? "1 movimiento" : `${item.evidence.length} movimientos`}</summary>
      <ul>{item.evidence.map((e, i) => <li key={`${e.id}-${i}`}><a className="h-fila k-par" href={entryLink(e.id)}><span className="num h-crece">{dateShort(e.date)}</span><span className="num">{money(e.amount_cents, item.currency, symbol)}</span></a></li>)}</ul>
    </details>
  );
}

export function AnomalyRows({ items, symbol }) {
  return items.map((item) => (
    <li key={`${item.kind}-${item.entry_id}`}>
        <div className="k-fila-c"><a className="k-link h-crece" href={entryLink(item.entry_id)} translate="no"><b>{item.counterparty}</b></a><b className="num">{money(item.amount_cents, item.currency, symbol)}</b></div>
        <div className="k-fila-c"><span className={item.severity === "high" ? "k-malo" : ""}>{KINDS[item.kind]}</span><span className="k-t3 num">{dateShort(item.date)}</span><span className="k-t3" translate="no">{item.account}</span></div>
        <p className="k-t2" translate="no">{item.reason}</p>
        <EvidenceLinks item={item} symbol={symbol} />
      </li>));
}

function useEvidence(what, month, tick) {
  const [retry, setRetry] = useState(0);
  const [stored, setStored] = useState(null);
  const key = JSON.stringify([what, month, tick, retry]);
  const result = stored?.key === key ? stored : null;
  useEffect(() => {
    let alive = true;
    (what === "odd" ? api.anomalies(month) : api.recurring(month)).then((data) => alive && setStored({ key, data })).catch((e) => alive && setStored({ key, error: e.message }));
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useCopilotContext(() => ({ view: { report_evidence: { kind: what, requested_month: month, applied_month: result?.data?.to || null, state: result?.error ? "error" : result ? "ready" : "loading" } } }));
  const waiting = result?.error ? <p className="h-error" role="alert">{result.error} <button type="button" className="k-link" onClick={() => setRetry((n) => n + 1)}>Reintentar</button></p>
    : result ? null : <span className="h-carga" role="status">Buscando</span>;
  return [result?.data, waiting];
}

/** Charges out of the ordinary for their merchant. */
export function OddCharges({ month, tick, symbol }) {
  const [data, waiting] = useEvidence("odd", month, tick);
  if (waiting) return waiting;
  if (!data.anomalies.length) return <Empty text={`Nada raro hasta ${monthLabel(month)}`} />;
  return <ul className="k-lista" data-testid="anomalies"><AnomalyRows items={data.anomalies} symbol={symbol} /></ul>;
}

/** Payments that come back every month or quarter, read in what is already written. */
export function Recurring({ month, tick, symbol }) {
  const [data, waiting] = useEvidence("recurring", month, tick);
  if (waiting) return waiting;
  if (!data.candidates.length) return <Empty text="Nada se repite todavía" />;
  return (
    <div className="k-rueda-x"><table className="h-tabla k-suelta">
      <thead><tr><th>Concepto</th><th className="k-dk">Cada</th><th className="r">Lo habitual</th><th className="r">El último</th><th className="k-dk">Precio</th></tr></thead>
      <tbody>{data.candidates.map((item, i) => (
        <tr key={`${item.account}-${item.counterparty}-${i}`}>
          <td><b translate="no">{item.counterparty}</b><EvidenceLinks item={item} symbol={symbol} /></td>
          <td className="k-dk">{item.frequency === "monthly" ? "Mes" : "Trimestre"}</td>
          <td className="r num">{money(item.typical_amount_cents, item.currency, symbol)}</td>
          <td className="r num">{money(item.latest_amount_cents, item.currency, symbol)}<span className="k-t-doble">{dateShort(item.last_date)}</span></td>
          <td className="k-dk">{item.variable ? "Cambia cada vez" : item.price_change ? <span className={item.change_cents > 0 ? "k-malo" : ""}>{item.change_cents > 0 ? "Ha subido" : "Ha bajado"} {money(Math.abs(item.change_cents), item.currency, symbol)}</span> : "Estable"}</td>
        </tr>))}</tbody>
    </table></div>
  );
}
