import React, { useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { dateShort, formatCents } from "../format.js";
import { useAction } from "./ui.jsx";

/** What is known of the month while nobody has said how much there is or what comes in, and the field that gives what is missing. */
export default function AskMoney({ cash, onSaved }) {
  const { notify, refresh, settings } = useApp();
  const [run, busy] = useAction(notify);
  const [values, setValues] = useState({});
  const { asked, told } = cash, unit = cash.currency === "EUR" ? settings?.currency_symbol || "€" : cash.currency, money = (cents) => formatCents(cents, unit);
  const set = (key) => (event) => setValues((v) => ({ ...v, [key]: event.target.value }));
  const say = async (body) => { if (await run(() => api.money.say(body), "Guardado.")) { setValues({}); await refresh(); onSaved?.(); } };
  const send = (body, ready) => (event) => { event.preventDefault(); if (ready) say(body); };
  return (
    <section className="k-saber" aria-label="Lo que se sabe del mes">
      <p><span className="num">{`${money(told.spent_cents)} gastados este mes`}</span>{told.usual_cents > 0 && <span className="num">{`, ${money(told.usual_cents)} más si sigue como siempre`}</span>}.{" "}
        {told.due_cents > 0 && <span className="num">{`${money(told.due_cents)} en recibos antes del ${dateShort(told.until)}.`}</span>}</p>
      {asked.accounts.map((a) => (
        <form key={a.id} onSubmit={send({ account_id: a.id, balance: values[a.id] }, values[a.id]?.trim())}>
          <label><span>¿Cuánto hay hoy en <b translate="no">{a.name}</b>?</span><input className="h-campo num" inputMode="decimal" value={values[a.id] || ""} onChange={set(a.id)} placeholder="0,00" /></label>
          <button type="submit" className="h-btn h-btn-1" disabled={busy || !values[a.id]?.trim()}>Guardar</button>
        </form>))}
      {asked.income && !asked.accounts.length && (
        <form onSubmit={send({ income: values.income, day: Number(values.day) || 28 }, values.income?.trim())}>
          <label><span>¿Cuánto entra al mes?</span><input className="h-campo num" inputMode="decimal" value={values.income || ""} onChange={set("income")} placeholder="0,00" /></label>
          <label><span>El día</span><input className="h-campo num k-dia-c" inputMode="numeric" value={values.day || ""} onChange={set("day")} placeholder="28" /></label>
          <button type="submit" className="h-btn h-btn-1" disabled={busy || !values.income?.trim()}>Guardar</button>
          <button type="button" className="h-btn h-btn-0" disabled={busy} onClick={() => say({ income: 0 })}>Nada fijo</button>
        </form>)}
    </section>
  );
}
