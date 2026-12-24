import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../App.jsx";
import { dateLabel } from "../format.js";
import ApplyPaymentAmount from "./ApplyPaymentAmount.jsx";
import { familyLanguage } from "./FamilyArrival.jsx";
import { useAction } from "./ui.jsx";

export default function IncomeAllocation({ entry, onChanged }) {
  const { notify } = useApp();
  const [run, busy] = useAction(notify);
  const language = familyLanguage();
  const en = language === "en";
  const available = entry.receivable_available;
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!expanded || !available?.cents) return;
    let active = true;
    setResult(null);
    const timer = setTimeout(async () => {
      try {
        const { items } = await api.receivables.candidatesForIncome(entry.id, query);
        if (active) setResult({ items });
      } catch {
        if (active) setResult({ error: true });
      }
    }, query ? 180 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [expanded, available?.cents, entry.id, query, attempt]);

  const apply = async (invoice, amount) => {
    const out = await run(() => api.receivables.recordPayment(invoice.id, entry.id, amount, language),
      en ? "Payment applied." : "Abono aplicado.");
    if (out) await onChanged();
    return out;
  };

  if (!available?.cents) return null;
  return (
    <section className="rounded-md border p-3 space-y-3" style={{ borderColor: "var(--line)" }}
      aria-label={en ? "Apply income to invoices" : "Aplicar ingreso a facturas"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px]"><span className="num font-semibold">{available.amount}</span>{" "}
          <span className="help">{en ? "available to apply" : "disponibles para aplicar"}</span>
        </p>
        <button type="button" className="btn btn-sm" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
          {expanded ? (en ? "Close search" : "Cerrar búsqueda") : (en ? "Apply to invoice" : "Aplicar a factura")}
        </button>
      </div>
      {expanded && <>
        <label className="block">
          <span className="label">{en ? "Find invoices" : "Buscar facturas"}</span>
          <input type="search" value={query} className="field w-full"
            placeholder={en ? "Client, reference or description" : "Cliente, referencia o concepto"}
            onChange={(event) => setQuery(event.target.value)} />
        </label>
        {!result ? <p role="status" className="help">{en ? "Loading invoices…" : "Cargando facturas…"}</p>
          : result.error ? <p role="alert" className="help">
            {en ? "Invoices could not be loaded." : "No se pudieron cargar las facturas."}{" "}
            <button type="button" className="btn-link" onClick={() => setAttempt((n) => n + 1)}>{en ? "Retry" : "Reintentar"}</button>
          </p>
          : !result.items.length ? <p role="status" className="help">
            {en ? "No outstanding invoices match." : "No hay facturas pendientes que coincidan."}
          </p>
          : <ul className="max-h-72 overflow-auto divide-y divide-[var(--line)]">
            {result.items.map((invoice) => <ApplyPaymentAmount key={invoice.id} cents={invoice.amount_cents}
              amount={invoice.amount} action={en ? "Apply" : "Aplicar"} submitLabel={en ? "Apply amount" : "Aplicar importe"}
              busy={busy} onApply={(amount) => apply(invoice, amount)}>
              <div className="min-w-0">
                <a className="btn-link font-semibold text-left" href={invoice.path}>
                  {invoice.client}{invoice.reference && ` · ${invoice.reference}`}
                </a>
                {invoice.concept && <div className="help" translate="no">{invoice.concept}</div>}
                <div className="help">{invoice.remaining_amount} {en ? "outstanding" : "por cobrar"} · {dateLabel(invoice.due_date)}</div>
              </div>
            </ApplyPaymentAmount>)}
          </ul>}
      </>}
    </section>
  );
}
