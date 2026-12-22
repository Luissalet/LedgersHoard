import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { Field } from "./ui.jsx";
import BalanceCheck from "./BalanceCheck.jsx";
import { formatCents, today } from "../format.js";
import { useCopilotContext } from "../copilot-hooks.js";

export default function AccountBalanceSnapshot({ onClosingSaved }) {
  const { accounts, settings } = useApp();
  const [at, setAt] = useState(() => sessionStorage.getItem("ledger.balance.at") ?? today());
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const applied = useRef(null);
  const load = async (date) => {
    const version = ++request.current;
    applied.current = date;
    setLoading(true); setError(null); setResult(null);
    try {
      const data = await api.accounts.balances(date);
      if (version === request.current) setResult(data);
    } catch (e) {
      if (version === request.current) setError(e.message);
    } finally {
      if (version === request.current) setLoading(false);
    }
  };
  useEffect(() => {
    if (applied.current === at) void load(at);
    // Refresh recorded data without replacing the selected date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts]);
  useEffect(() => () => { request.current++; }, []);
  useCopilotContext(() => ({ view: { balance_at: at, balances_applied_at: result?.at || null } }));
  const changeDate = (event) => {
    request.current++; applied.current = null;
    sessionStorage.setItem("ledger.balance.at", event.target.value);
    setAt(event.target.value); setResult(null); setError(null); setLoading(false);
  };
  return (
    <details className="k-bloque">
      <summary className="cursor-pointer font-semibold">Saldo en una fecha</summary>
      <div className="mt-3 space-y-3">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void load(at); }}>
          <Field label="Al acabar el día"><input className="h-campo" type="date" value={at} onChange={changeDate} required /></Field>
          <button type="submit" className="h-btn" disabled={loading || !at}>{loading ? "Calculando" : "Ver saldos"}</button>
        </form>
        {error && <p role="alert" className="h-error">{error}</p>}
        
        {result && <div className="space-y-2">
          
          {!result.accounts.length ? <p className="h-sub">Todavía no hay cuentas</p> : <div className="k-rueda-x" role="region" aria-label="Saldos" tabIndex={0}>
            <table className="h-tabla"><thead><tr><th scope="col">Cuenta</th><th scope="col" className="r">Saldo</th></tr></thead><tbody>
              {result.accounts.map((account) => <tr key={account.id}><td translate="no">{account.name}</td><td className="r num">{formatCents(account.balance, account.currency === "EUR" ? settings?.currency_symbol || "€" : account.currency)}</td></tr>)}
            </tbody></table>
          </div>}
          {result.accounts.length > 0 && <BalanceCheck key={result.at} accounts={result.accounts} at={result.at} onClosingSaved={onClosingSaved} />}
        </div>}
      </div>
    </details>
  );
}
