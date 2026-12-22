import React, { useState } from "react";
import { Field } from "./ui.jsx";
import StatementEvidence from "./StatementEvidence.jsx";
import { isEnglish, productRequest } from "../product-api.js";
import { centsToText } from "../format.js";

export function StatementResult({ result, children }) {
  const en = isEnglish();
  const money = (cents) => new Intl.NumberFormat(en ? "en-GB" : "es-ES", { style: "currency", currency: result.currency }).format(cents / 100);
  return <div className="space-y-3">
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-[13px]" role="status">
      <div><dt className="help">{en ? "Statement" : "Extracto"}</dt><dd className="num font-semibold">{money(result.statement_cents)}</dd></div>
      <div><dt className="help">{en ? "Recorded" : "Registrado"}</dt><dd className="num font-semibold">{money(result.recorded_cents)}</dd></div>
      <div><dt className="help">{en ? "Difference (statement minus ledger)" : "Diferencia (extracto menos libro)"}</dt><dd className="num font-semibold">{result.matches ? (en ? "Balances match" : "Saldos cuadrados") : money(result.difference_cents)}</dd></div>
    </dl>
    <div className="flex flex-wrap items-center gap-2">
      <a className="btn" href={result.movements_path}>{en ? "Review entries in this period" : "Revisar movimientos del periodo"}</a>
      {children}
    </div>
    <StatementEvidence result={result} money={money} />
  </div>;
}

export default function BalanceCheck({ accounts, at, from, statementCents, editDate = false, onClosingSaved }) {
  const en = isEnglish();
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [closing, setClosing] = useState(null);
  const submit = async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setResult(null);
    setError(false);
    setSaveError(false);
    setClosing(null);
    try { setResult(await productRequest("/api/accounts/compare-statement", "POST", { ...data, at: data.at || at })); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setSaving(true);
    setSaveError(false);
    try {
      const current = await productRequest("/api/statement-closings", "POST", {
        account_id: result.account_id, from: result.from, at: result.at, statement_balance: result.statement_cents / 100,
      });
      setClosing(current);
      onClosingSaved?.();
    } catch { setSaveError(true); }
    finally { setSaving(false); }
  };
  return <section className="space-y-3 border-t pt-4" style={{ borderColor: "var(--line)" }}>
    <h3 className="font-semibold">{en ? "Compare with a statement" : "Cuadrar con un extracto"}</h3>
    <form onSubmit={submit} onChange={() => { setResult(null); setError(false); setSaveError(false); setClosing(null); }}>
      <fieldset disabled={busy || saving} className="grid items-end gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Field label={en ? "Account" : "Cuenta"}>
          <select className="field" name="account_id" defaultValue={accounts[0].id}>
            {accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}
          </select>
        </Field>
        <Field label={en ? "Closing balance" : "Saldo de cierre"}>
          <input className="field" name="statement_balance" inputMode="decimal"
            defaultValue={statementCents == null ? "" : centsToText(statementCents)} required />
        </Field>
        <Field label={en ? "Period starts" : "Inicio del periodo"}>
          <input className="field" name="from" type="date" defaultValue={from || `${at.slice(0, 7)}-01`} max={editDate ? undefined : at} />
        </Field>
        {editDate && <Field label={en ? "Closing date" : "Fecha de cierre"}>
          <input className="field" name="at" type="date" defaultValue={at} required />
        </Field>}
        <button className="btn btn-primary">{busy ? (en ? "Comparing…" : "Comparando…") : (en ? "Compare balances" : "Comparar saldos")}</button>
      </fieldset>
    </form>
    {error && <p className="expense" role="alert">{en ? "Could not compare balances. Check the amount and period and try again." : "No se pudieron comparar los saldos. Revisa el importe y el periodo y vuelve a intentarlo."}</p>}
    {saveError && <p className="expense" role="alert">{en ? "Could not save the closing. Try again." : "No se pudo guardar el cierre. Vuelve a intentarlo."}</p>}
    {result && <StatementResult result={result}>
      {closing ? <span role="status"><a href={closing.closing_path} className="btn-link">{en ? "Open saved closing" : "Abrir cierre guardado"}</a></span> :
        <button type="button" className="btn" disabled={saving} onClick={save}>
          {saving ? (en ? "Saving…" : "Guardando…") : (en ? "Save closing" : "Guardar cierre")}
        </button>}
    </StatementResult>}
  </section>;
}
