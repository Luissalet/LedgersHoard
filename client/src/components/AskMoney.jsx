import React, { useState } from "react";
import { api } from "../api.js";
import { useApp } from "../App.jsx";
import { Field, Section, useAction } from "./ui.jsx";
import { isEnglish } from "../product-api.js";
import { formatCents, dateLabel } from "../format.js";

/** What is known of the month while nobody has said how much there is or what comes in, with the fields that give it. */
export default function AskMoney({ cash, onSaved, className = "" }) {
  const { notify, refresh, settings } = useApp();
  const [run, busy] = useAction(notify);
  const [values, setValues] = useState({});
  const en = isEnglish();
  const t = (es, english) => (en ? english : es);
  const { asked, told } = cash;
  const money = (cents) => formatCents(cents, cash.currency === "EUR" ? settings?.currency_symbol || "€" : cash.currency);
  const set = (key) => (event) => setValues((v) => ({ ...v, [key]: event.target.value }));
  const say = async (body) => {
    if (await run(() => api.money.say(body), t("Guardado.", "Saved."))) { setValues({}); await refresh(); onSaved?.(); }
  };
  const send = (body) => (event) => { event.preventDefault(); say(body); };
  return (
    <Section title={t("Falta un dato para saber cuánto quedará", "One thing is missing to tell how much will be left")} className={className}>
      <p className="text-[13px]">
        <span className="num">{t(`${money(told.spent_cents)} gastados este mes`, `${money(told.spent_cents)} spent this month`)}</span>
        {told.usual_cents > 0 && <span className="num">{t(`, ${money(told.usual_cents)} más si sigue como siempre`, `, ${money(told.usual_cents)} more if it goes on as usual`)}</span>}.{" "}
        {told.due_cents > 0 && <span className="num">{t(`${money(told.due_cents)} en recibos antes del ${dateLabel(told.until)}.`, `${money(told.due_cents)} in bills before ${dateLabel(told.until)}.`)}</span>}
      </p>
      {asked.accounts.map((a) => (
        <form key={a.id} className="mt-3 flex flex-wrap items-end gap-2" onSubmit={send({ account_id: a.id, balance: values[a.id] })}>
          <Field label={t(`¿Cuánto hay hoy en ${a.name}?`, `How much is there today in ${a.name}?`)}>
            <input className="field num" inputMode="decimal" required value={values[a.id] || ""} onChange={set(a.id)} placeholder="0,00" />
          </Field>
          <button type="submit" className="btn btn-primary" disabled={busy || !values[a.id]?.trim()}>{t("Guardar", "Save")}</button>
        </form>
      ))}
      {asked.income && !asked.accounts.length && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={send({ income: values.income, day: Number(values.day) || 28 })}>
          <Field label={t("¿Cuánto entra al mes?", "How much comes in each month?")}>
            <input className="field num" inputMode="decimal" required value={values.income || ""} onChange={set("income")} placeholder="0,00" />
          </Field>
          <Field label={t("El día", "On day")} className="w-[80px]">
            <input className="field num" type="number" min="1" max="31" value={values.day || ""} onChange={set("day")} placeholder="28" />
          </Field>
          <button type="submit" className="btn btn-primary" disabled={busy || !values.income?.trim()}>{t("Guardar", "Save")}</button>
          <button type="button" className="btn" disabled={busy} onClick={() => say({ income: 0 })}>{t("Nada fijo", "Nothing regular")}</button>
        </form>
      )}
    </Section>
  );
}
