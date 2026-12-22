import React, { useEffect, useRef, useState } from "react";
import { Empty, Field, Page, Section } from "../components/ui.jsx";
import { isEnglish, productRequest } from "../product-api.js";
import { today } from "../format.js";
import { useCopilotRefresh } from "../copilot-hooks.js";

const PATH = "/api/savings-goals";
const copy = {
  es: {
    title: "Objetivos de ahorro", intro: "Controla cuánto has apartado y cuánto falta para cada objetivo.",
    new: "Nuevo objetivo", edit: "Editar objetivo", save: "Guardar objetivo", saving: "Guardando…", cancel: "Cancelar",
    name: "Nombre", target: "Importe objetivo", currency: "Moneda (código ISO)", date: "Fecha objetivo (opcional)",
    saved: "Apartado", remaining: "Falta", monthly: "Aportación mensual orientativa", deadline: "Fecha objetivo",
    met: "Objetivo alcanzado", archived: "Archivado", archive: "Archivar", restore: "Recuperar",
    show: "Aportaciones y retiradas", hide: "Ocultar aportaciones", amount: "Importe (negativo para retirar)",
    on: "Fecha", note: "Nota (opcional)", record: "Registrar", none: "Aún no hay aportaciones.",
    empty: "Crea un objetivo para calcular cuánto necesitas apartar.",
    loading: "Cargando objetivos…", historyLoading: "Cargando aportaciones…", failed: "No se pudieron cargar los datos.",
    saveFailed: "No se pudo guardar. Revisa los datos e inténtalo de nuevo.", retry: "Reintentar",
  },
  en: {
    title: "Savings goals", intro: "Track how much you have set aside and how much each goal still needs.",
    new: "New goal", edit: "Edit goal", save: "Save goal", saving: "Saving…", cancel: "Cancel",
    name: "Name", target: "Target amount", currency: "Currency (ISO code)", date: "Target date (optional)",
    saved: "Set aside", remaining: "Remaining", monthly: "Suggested monthly contribution", deadline: "Target date",
    met: "Goal reached", archived: "Archived", archive: "Archive", restore: "Restore",
    show: "Contributions and withdrawals", hide: "Hide contributions", amount: "Amount (negative to withdraw)",
    on: "Date", note: "Note (optional)", record: "Record", none: "No contributions yet.",
    empty: "Create a goal to work out how much to set aside.",
    loading: "Loading goals…", historyLoading: "Loading contributions…", failed: "The data could not be loaded.",
    saveFailed: "Could not save. Check the details and try again.", retry: "Retry",
  },
};

function GoalForm({ goal, labels: t, onSaved, onCancel }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const save = async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.due_date ||= null;
    setBusy(true);
    setError(false);
    try {
      await productRequest(goal ? `${PATH}/${goal.id}` : PATH, goal ? "PATCH" : "POST", data);
      onSaved();
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return <form className="space-y-3" onSubmit={save}>
    <Field label={t.name}><input className="h-campo" name="name" defaultValue={goal?.name} autoFocus required /></Field>
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label={t.target}><input className="h-campo" inputMode="decimal" name="target" defaultValue={goal ? goal.target_cents / 100 : ""} required /></Field>
      {!goal && <Field label={t.currency}><input className="h-campo uppercase" name="currency" defaultValue="EUR" required /></Field>}
      <Field label={t.date}><input className="h-campo" type="date" name="due_date" defaultValue={goal?.due_date || ""} /></Field>
    </div>
    {error && <p className="expense" role="alert">{t.saveFailed}</p>}
    <div className="flex flex-wrap gap-2">
      <button className="h-btn h-btn-1" disabled={busy}>{busy ? t.saving : t.save}</button>
      <button className="h-btn" type="button" onClick={onCancel}>{t.cancel}</button>
    </div>
  </form>;
}

function Contributions({ goal, labels: t, money, dateLabel, onChanged }) {
  const path = `${PATH}/${goal.id}`;
  const [history, setHistory] = useState(null);
  const [error, setError] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);

  const load = async () => {
    const ticket = ++generation.current;
    setError(false);
    try {
      const current = await productRequest(path);
      if (ticket === generation.current) setHistory(current.contributions);
    } catch {
      if (ticket === generation.current) setError(true);
    }
  };
  useEffect(() => { void load(); return () => { generation.current++; }; }, [path]);
  useCopilotRefresh(load);

  const record = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setBusy(true);
    setSaveError(false);
    try {
      const current = await productRequest(`${path}/contributions`, "POST", data);
      generation.current++;
      setHistory(current.contributions);
      setError(false);
      form.reset();
      onChanged();
    } catch { setSaveError(true); }
    finally { setBusy(false); }
  };

  return <div className="mt-4 space-y-3 border-t pt-4" style={{ borderColor: "var(--line)" }}>
    {!goal.archived && <form onSubmit={record} className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label={t.amount}><input className="h-campo" inputMode="decimal" name="amount" required /></Field>
        <Field label={t.on}><input className="h-campo" name="date" type="date" defaultValue={today()} required /></Field>
        <Field label={t.note}><input className="h-campo" name="note" /></Field>
      </div>
      {saveError && <p className="expense" role="alert">{t.saveFailed}</p>}
      <button className="h-btn h-btn-1" disabled={busy}>{busy ? t.saving : t.record}</button>
    </form>}
    {error && <p role="alert" className="expense">{t.failed} <button type="button" className="k-link" onClick={load}>{t.retry}</button></p>}
    {!history && !error && <p className="h-sub" role="status">{t.historyLoading}</p>}
    {history && (history.length ? <ul>
      {history.map((item) => <li className="flex items-start justify-between gap-3 border-b py-2" style={{ borderColor: "var(--line)" }} key={item.id}>
        <span className="min-w-0 break-words"><time dateTime={item.date}>{dateLabel(item.date)}</time>{item.note && <span className="h-sub ml-2">{item.note}</span>}</span>
        <span className="num shrink-0">{money(item.amount_cents, goal.currency)}</span>
      </li>)}
    </ul> : <p className="h-sub">{t.none}</p>)}
  </div>;
}

export default function SavingsGoals() {
  const language = isEnglish() ? "en-GB" : "es-ES";
  const t = isEnglish() ? copy.en : copy.es;
  const [goals, setGoals] = useState(null);
  const [error, setError] = useState(false);
  const [actionError, setActionError] = useState(false);
  const [editor, setEditor] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [archiving, setArchiving] = useState(null);
  const generation = useRef(0);
  const money = (cents, currency) => new Intl.NumberFormat(language, { style: "currency", currency }).format(cents / 100);
  const dateLabel = (date) => new Intl.DateTimeFormat(language, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(date));

  const load = async () => {
    const ticket = ++generation.current;
    setError(false);
    try {
      const list = await productRequest(PATH);
      if (ticket === generation.current) setGoals(list);
    } catch {
      if (ticket === generation.current) setError(true);
    }
  };
  useEffect(() => { void load(); return () => { generation.current++; }; }, []);
  useCopilotRefresh(load);

  const saved = () => { setEditor(null); void load(); };
  const archive = async (goal) => {
    setActionError(false);
    setArchiving(goal.id);
    try {
      await productRequest(`${PATH}/${goal.id}`, "PATCH", { archived: !goal.archived });
      await load();
    } catch { setActionError(true); }
    finally { setArchiving(null); }
  };

  return <Page title={t.title} description={t.intro}
    actions={editor !== "new" && <button className="h-btn h-btn-1" type="button" onClick={() => setEditor("new")}>{t.new}</button>}>
    <div className="space-y-4 pb-16">
      {editor === "new" && <Section title={t.new}><GoalForm labels={t} onSaved={saved} onCancel={() => setEditor(null)} /></Section>}
      {error && <p className="expense" role="alert">{t.failed} <button type="button" className="k-link" onClick={load}>{t.retry}</button></p>}
      {actionError && <p className="expense" role="alert">{t.saveFailed}</p>}
      {!goals && !error && <p className="h-sub" role="status">{t.loading}</p>}
      {goals?.length === 0 && !editor && <Empty text={t.empty} />}
      {goals?.map((goal) => <Section key={goal.id}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="min-w-0 break-words font-semibold">{goal.name}</h2>
          <p className="num">{money(goal.saved_cents, goal.currency)} <span className="h-sub">/ {money(goal.target_cents, goal.currency)}</span></p>
        </div>
        <progress className="k-meta mt-2 h-2 w-full" max={goal.target_cents}
          value={Math.max(0, Math.min(goal.saved_cents, goal.target_cents))} aria-label={`${goal.name}: ${t.saved}`} />
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          <span>{goal.remaining_cents ? `${t.remaining}: ${money(goal.remaining_cents, goal.currency)}` : t.met}</span>
          {goal.due_date && <span className="h-sub">{t.deadline}: {dateLabel(goal.due_date)}</span>}
          {!!goal.monthly_cents && <span className="h-sub">{t.monthly}: {money(goal.monthly_cents, goal.currency)}</span>}
          {goal.archived && <span className="h-ins">{t.archived}</span>}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="h-btn" aria-expanded={expanded === goal.id} onClick={() => setExpanded(expanded === goal.id ? null : goal.id)}>{expanded === goal.id ? t.hide : t.show}</button>
          <button type="button" className="h-btn" onClick={() => setEditor(goal.id)}>{t.edit}</button>
          <button type="button" className="h-btn" disabled={archiving !== null} onClick={() => archive(goal)}>{goal.archived ? t.restore : t.archive}</button>
        </div>
        {editor === goal.id && <div className="mt-4"><GoalForm goal={goal} labels={t} onSaved={saved} onCancel={() => setEditor(null)} /></div>}
        {expanded === goal.id && <Contributions goal={goal} labels={t} money={money} dateLabel={dateLabel} onChanged={load} />}
      </Section>)}
    </div>
  </Page>;
}
