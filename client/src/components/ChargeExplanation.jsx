import React, { useState } from "react";
import { isEnglish, productRequest } from "../product-api.js";

const LABELS = {
  usage: ["Consumo", "Usage"], price: ["Precio", "Price"], period: ["Periodo", "Period"], year: ["Hace un año", "A year ago"], usual: ["Lo habitual", "Usual amount"],
};

/** Why this charge differs from the last accepted one of the same merchant: the figures found, or what is missing to know. */
export default function ChargeExplanation({ txId, messageId }) {
  const en = isEnglish();
  const [answer, setAnswer] = useState(null);
  const [state, setState] = useState("idle");
  const ask = async () => {
    setState("busy");
    try {
      setAnswer(await productRequest(`/api/charges/explain?${new URLSearchParams(txId ? { tx_id: txId } : { message_id: messageId })}`));
      setState("idle");
    } catch { setState("error"); }
  };
  const money = (cents) => new Intl.NumberFormat(en ? "en-GB" : "es-ES", { style: "currency", currency: answer.currency }).format(cents / 100);
  const sentence = () => {
    const { reasons, charge, previous, difference_cents: gap } = answer;
    if (!previous) return en ? `First charge from ${charge.counterparty}: there is nothing to compare it with.` : answer.verdict;
    if (!en) return answer.verdict;
    if (!gap) return `${charge.counterparty}: same amount as on ${previous.date}.`;
    return `${charge.counterparty} is ${money(Math.abs(gap))} ${gap > 0 ? "higher" : "lower"} than on ${previous.date}.${reasons.some((reason) => reason.effect_cents != null) ? ""
      : " The movements do not say why: link the bill to compare usage and period."}`;
  };
  const detail = (reason) => {
    if (!en) return reason.text;
    const effect = reason.effect_cents == null ? "" : `: ${reason.effect_cents > 0 ? "+" : ""}${money(reason.effect_cents)}`;
    if (reason.kind === "usage") return `${reason.now} ${reason.unit}, was ${reason.before}${effect}.`;
    if (reason.kind === "price") return `${reason.now.toFixed(3)} per ${reason.unit}, was ${reason.before.toFixed(3)} (fixed part included)${effect}.`;
    if (reason.kind === "period") return `${reason.now} days, was ${reason.before}${effect}.`;
    if (reason.kind === "year") return `${money(reason.before)} on ${reason.date}${reason.seasonal ? ": it fits the time of year" : ""}.`;
    return `${money(reason.low)} to ${money(reason.high)}, normally ${money(reason.before)}.`;
  };
  return <section className="space-y-2 border-t pt-4" style={{ borderColor: "var(--line)" }}>
    {!answer && <button type="button" className="btn btn-sm" disabled={state === "busy"} onClick={ask}>
      {state === "busy" ? (en ? "Comparing…" : "Comparando…") : (en ? "Compare with the last bill" : "Comparar con el último recibo")}</button>}
    {state === "error" && <p className="expense" role="alert">{en ? "Could not compare this charge." : "No se pudo comparar este cargo."}</p>}
    {answer && <div role="status" className="space-y-2">
      <p className="text-[13px] font-semibold">{sentence()}</p>
      {answer.reasons.length > 0 && <dl className="grid gap-x-3 gap-y-1 text-[13px]" style={{ gridTemplateColumns: "max-content minmax(0,1fr)" }}>
        {answer.reasons.map((reason) => <React.Fragment key={reason.kind}><dt className="help">{LABELS[reason.kind][en ? 1 : 0]}</dt><dd>{detail(reason)}</dd></React.Fragment>)}
      </dl>}
      {answer.previous && <a className="btn-link text-[13px]" href={answer.previous.path.slice(1)}>{en ? "Open the previous charge" : "Abrir el cargo anterior"}</a>}
    </div>}
  </section>;
}
