import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import FamilyLinks, { hasFamilyUri } from "../components/FamilyLinks.jsx";
import { Icon16 } from "../components/kit.jsx";
import { useProposals } from "../components/ProposalMarks.jsx";
import { Missing, RecordForm, Records, copyAddress, useSelected } from "../components/Records.jsx";
import { Page, Section, Empty, Modal, useAction } from "../components/ui.jsx";
import { centsToText, dateLabel, dateShort, formatCents } from "../format.js";
import { useCopilotRefresh } from "../copilot-hooks.js";

const PERIOD = { monthly: "al mes", yearly: "al año", weekly: "a la semana", unknown: "" };
const PERIODS = [["monthly", "Cada mes"], ["yearly", "Cada año"], ["weekly", "Cada semana"], ["unknown", "Sin determinar"]];
const STATUS = [["active", "Activa"], ["trial", "En prueba"], ["paused", "En pausa"], ["cancelled", "Cancelada"]];
const GROUP = { active: "Activas", trial: "Activas", paused: "En pausa", cancelled: "Canceladas" };
const ORDER = { active: 0, trial: 0, paused: 1, cancelled: 2 };

/** What it has cost, charge by charge; the last one is today's price. */
function Prices({ history, unit }) {
  if (!history?.length) return null;
  const amounts = history.map((h) => h.amount_cents), max = Math.max(...amounts), min = Math.min(...amounts);
  return (
    <section className="k-parte">
      <header><h3>Lo cobrado</h3>{max !== min && <span className={amounts.at(-1) > amounts[0] ? "k-malo num" : "num"}>{amounts.at(-1) > amounts[0] ? "+" : ""}{formatCents(amounts.at(-1) - amounts[0], unit)} desde {dateShort(history[0].date)}</span>}</header>
      <div className="k-precios" role="img" aria-label={`Precios: ${history.map((h) => formatCents(h.amount_cents, unit)).join(", ")}`}>
        {history.slice(-24).map((h, i, all) => <span key={`${h.date}-${i}`} title={`${dateLabel(h.date)}: ${formatCents(h.amount_cents, unit)}`} className={i === all.length - 1 ? "k-hoy" : ""} style={{ height: `${max === min ? 60 : 30 + ((h.amount_cents - min) / (max - min)) * 70}%` }} />)}
      </div>
      <ul>{history.slice(-4).reverse().map((h, i) => <li key={`${h.date}-${i}`} className="h-dato k-par"><span className="num">{dateShort(h.date)}{h.extra && <span className="k-t3"> cargo extra</span>}</span><span className="num">{formatCents(h.amount_cents, unit)}</span></li>)}</ul>
    </section>
  );
}

export default function Suscripciones() {
  const { categories, accounts, notify, settings } = useApp();
  const symbol = settings?.currency_symbol || "€";
  const unit = (currency) => (!currency || currency === "EUR" ? symbol : currency);
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [run, busy] = useAction(notify);
  const [adding, setAdding] = useState(false);
  const [id, choose] = useSelected("subscription");
  const load = useCallback(async () => {
    try {
      const [subs, notes] = await Promise.all([api.subscriptions.list(30), api.mail.notifications(60)]);
      setData(subs); setFailed(null);
      setAlerts(notes.notifications.filter((n) => n.kind.startsWith("subscription") || n.kind === "payment.failed" || n.kind.includes("trial") || n.kind.includes("price")).slice(0, 8));
    } catch (e) { setFailed(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useCopilotRefresh(() => { load(); });

  const rows = useMemo(() => [...(data?.subscriptions || [])].sort((a, b) => ORDER[a.status] - ORDER[b.status] || String(a.next_charge || "9").localeCompare(String(b.next_charge || "9")) || a.merchant.localeCompare(b.merchant)), [data]);
  const chosen = rows.find((s) => s.id === id);
  const proposals = useProposals(chosen ? `hoard://ledger/subscription/${chosen.id}` : "");
  const expense = categories.filter((c) => c.kind === "expense" && (!c.archived || c.id === chosen?.category_id)).map((c) => [c.id, c.name, true]);
  const fields = [
    { key: "merchant", label: "Servicio", required: true, maxLength: 80, first: true },
    { key: "amount", label: "Importe", type: "amount", required: true },
    { key: "currency", label: "Moneda", required: true, minLength: 3, maxLength: 3, style: { textTransform: "uppercase", width: 80 } },
    { key: "period", label: "Se cobra", type: "select", options: PERIODS },
    { key: "status", label: "Estado", type: "select", options: STATUS },
    { key: "next_charge_date", label: "Próximo cobro", type: "date" },
    { key: "trial_end_date", label: "Prueba hasta", type: "date", when: (f) => f.status === "trial" || !!f.trial_end_date },
    { key: "category_id", label: "Categoría", type: "select", place: "category", options: [["", "Sin categoría"], ...expense] },
    { key: "account_id", label: "Cuenta", type: "select", place: "account", options: [["", "Sin indicar"], ...accounts.filter((a) => !a.archived || a.id === chosen?.account_id).map((a) => [a.id, a.name, true])] },
    { key: "notes", label: "Nota", type: "textarea", maxLength: 300 },
  ];
  const formOf = (s) => ({ merchant: s.merchant, amount: centsToText(s.amount_cents), currency: s.currency || "EUR", period: s.period, status: s.status, next_charge_date: s.next_charge_date || "", trial_end_date: s.trial_end_date || "", category_id: s.category_id || "", account_id: s.account_id || "", notes: s.notes || "" });
  const payload = (values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, ["next_charge_date", "trial_end_date", "category_id", "account_id"].includes(k) ? v || null : k === "currency" ? v.trim().toUpperCase() : k === "merchant" ? v.trim() : v]));
  const patch = async (s, values, text = "Suscripción guardada.") => { const out = await run(() => api.subscriptions.update(s.id, payload(values)), text); if (out) await load(); return !!out; };
  const create = async (values) => {
    const out = await run(() => api.subscriptions.create(payload(values)), "Suscripción añadida.");
    if (out) { setAdding(false); await load(); choose(out.id || ""); }
    return !!out;
  };
  const remove = async (s) => { if (await run(() => api.subscriptions.remove(s.id), "Suscripción borrada.")) { choose(""); await load(); } };
  const detect = async () => {
    const out = await run(() => api.subscriptions.detect());
    if (out) { notify({ kind: "ok", text: out.created.length === 1 ? "Una suscripción encontrada." : out.created.length ? `${out.created.length} suscripciones encontradas.` : "No hay ninguna nueva." }); await load(); }
  };
  const charges = (s) => `#/movimientos?${new URLSearchParams({ from: "", text: s.merchant })}`;
  const menu = (s) => s && [
    { label: "Ver sus cargos", icon: "lista", run: () => { window.location.hash = charges(s); } },
    { label: "Copiar dirección", icon: "copiar", run: () => copyAddress(`hoard://ledger/subscription/${s.id}`, notify) },
    null,
    s.status !== "active" && { label: "Activar", icon: "ok", run: () => patch(s, { status: "active" }, "Suscripción activa.") },
    s.status === "active" && { label: "Poner en pausa", icon: "reloj", run: () => patch(s, { status: "paused" }, "Suscripción en pausa.") },
    s.status !== "cancelled" && { label: "Marcar cancelada", icon: "x", run: () => patch(s, { status: "cancelled" }, "Suscripción cancelada.") },
    null,
    { label: "Borrar", icon: "papelera", danger: true, keys: "Supr", run: () => remove(s) },
  ].filter((x) => x !== false);
  const live = rows.filter((s) => ORDER[s.status] === 0);
  return (
    <Page title="Suscripciones" wide status={data ? <span>{live.length === 1 ? "1 activa" : `${live.length} activas`}{data.unknown_period > 0 ? `, ${data.unknown_period} sin periodo` : ""}</span> : undefined}
      actions={<><button type="button" className="h-btn k-no-m" onClick={detect} disabled={busy}>Buscar en los movimientos</button><button type="button" className="h-btn h-btn-1" aria-label="Añadir" onClick={() => setAdding(true)}><Icon16 n="mas" /><span className="k-no-m">Añadir</span></button></>}
      inspector={chosen ? (
        <RecordForm key={chosen.id} id={chosen.id} initial={formOf(chosen)} fields={fields} editor={{ kind: "subscription-form" }} busy={busy} title={chosen.merchant} items={() => menu(chosen)} onClose={() => choose("")} proposals={proposals}
          onSave={(values) => patch(chosen, values)} foot={<><span className="h-crece" /><a className="h-btn" href={charges(chosen)}>Ver sus cargos</a></>}>
          {chosen.next_charge_estimated && chosen.next_charge && <p className="k-t2">Se espera el {dateLabel(chosen.next_charge)}: el cobro anterior aún no ha llegado.</p>}
          {hasFamilyUri(chosen.notes) && <FamilyLinks as="p" key={chosen.notes} translate="no">{chosen.notes}</FamilyLinks>}
          <Prices history={chosen.price_history} unit={unit(chosen.currency)} />
        </RecordForm>
      ) : id && data && <Missing onClose={() => choose("")} />}>
      {failed && <p role="alert" className="h-error">No se pudieron leer: {failed} <button className="k-link" type="button" onClick={load}>Reintentar</button></p>}
      {data?.totals.length > 0 && <div className="k-cifras">{data.totals.map((t) => <React.Fragment key={t.currency}>
        <div><span>{data.totals.length > 1 ? `Al mes, en ${t.currency}` : "Al mes"}</span><b>{t.monthly_text}</b></div><div><span>{data.totals.length > 1 ? `Al año, en ${t.currency}` : "Al año"}</span><b>{t.yearly_text}</b></div></React.Fragment>)}</div>}
      {rows.length > 0 && <Records label="Suscripciones" rows={rows} id={id} onChoose={choose} kind="subscription" type="deadline" titleOf={(s) => s.merchant} menu={menu} onDelete={remove} groupOf={(s) => GROUP[s.status]} dim={(s) => ORDER[s.status] > 0}
        columns={[
          { key: "merchant", name: "Servicio", cell: (s) => <span className="k-corta k-con-punto"><span translate="no">{s.merchant}</span>{s.status === "trial" && <span className="h-ins h-ins-on">Prueba hasta {dateShort(s.trial_end_date) || "sin fecha"}</span>}</span> },
          { key: "category", name: "Categoría", cls: "k-dk", width: 150, own: true, cell: (s) => categories.find((c) => c.id === s.category_id)?.name || "" },
          { key: "next", name: "Próximo cobro", cls: "num", width: 130, narrow: 84, cell: (s) => (s.next_charge ? dateShort(s.next_charge) : "") },
          { key: "year", name: "Al año", cls: "k-dk h-num num", width: 120, cell: (s) => (s.yearly_cents != null && ORDER[s.status] === 0 ? formatCents(s.yearly_cents, unit(s.currency)) : "") },
          { key: "amount", name: "Importe", cls: "h-num num", width: 170, narrow: 124, cell: (s) => <><b className="k-t1">{formatCents(s.amount_cents, unit(s.currency))}</b> <span className="k-t3">{PERIOD[s.period]}</span></> },
        ]} />}
      {data && !rows.length && <Empty text="Todavía no hay suscripciones" action={<button type="button" className="h-btn" onClick={detect} disabled={busy}>Buscar en los movimientos</button>} />}
      {alerts.length > 0 && <div className="k-hoja-n"><Section title="Avisos">
        <ul className="k-lista">{alerts.map((n) => <li key={n.id} translate="no"><b>{n.title}</b>{n.body && <div className="k-t2">{n.body}</div>}</li>)}</ul>
      </Section></div>}
      <Modal open={adding} title="Nueva suscripción" onClose={() => setAdding(false)}>
        <RecordForm initial={{ merchant: "", amount: "", currency: "EUR", period: "monthly", status: "active", next_charge_date: "", trial_end_date: "", category_id: "", account_id: "", notes: "" }} fields={fields} editor={{ kind: "subscription-form" }} busy={busy} submit="Añadir" onCancel={() => setAdding(false)} onSave={create} />
      </Modal>
    </Page>
  );
}
