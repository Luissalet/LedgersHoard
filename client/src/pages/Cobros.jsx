import { filterReceivables } from "../../../server/receivable-search.js";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import ApplyPaymentAmount from "../components/ApplyPaymentAmount.jsx";
import { familyLanguage, useAddressParam } from "../components/FamilyArrival.jsx";
import FamilyLinks, { hasFamilyUri } from "../components/FamilyLinks.jsx";
import { SideGroup, SideRow } from "../components/Frame.jsx";
import { Icon16, MenuButton } from "../components/kit.jsx";
import { useProposals } from "../components/ProposalMarks.jsx";
import { Missing, RecordForm, Records, copyAddress, useSelected } from "../components/Records.jsx";
import { Page, Section, Empty, Field, Modal, useAction } from "../components/ui.jsx";
import { centsToText, dateLabel, dateShort, today } from "../format.js";
import { useCopilotRefresh } from "../copilot-hooks.js";

const STATUS = { pending: "Pendiente", overdue: "Vencida", paid: "Cobrada", paused: "En pausa" };
const MANY = { pending: "Pendientes", overdue: "Vencidas", paid: "Cobradas", paused: "En pausa" };
const NOTICE_STATE = { draft: "Borrador", sent: "Enviado", discarded: "Descartado" };
const TONE = { sobrio: "Sobrio", cercano: "Cercano", formal: "Formal" };
const FIELDS = [
  { key: "client", label: "Cliente", required: true, maxLength: 120, first: true },
  { key: "concept", label: "Concepto", maxLength: 300 },
  { key: "amount", label: "Importe", type: "amount", required: true },
  { key: "due_date", label: "Vence", type: "date", required: true },
  { key: "issued_date", label: "Emitida", type: "date" },
  { key: "reference", label: "Referencia", maxLength: 80 },
  { key: "email", label: "Correo", type: "email", maxLength: 200 },
  { key: "payment_link", label: "Enlace de pago", maxLength: 500 },
  { key: "payment_terms", label: "Cómo pagar", maxLength: 2000 },
  { key: "notes", label: "Nota", type: "textarea", maxLength: 2000 },
];
const formOf = (r) => ({ client: r.client, email: r.email || "", concept: r.concept || "", amount: centsToText(r.amount_cents), issued_date: r.issued_date, due_date: r.due_date, reference: r.reference || "", payment_link: r.payment_link || "", payment_terms: r.payment_terms || "", notes: r.notes || "" });
const trimmed = (values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]));

function NoticeCard({ notice, onSave, onSend, onDiscard, busy }) {
  const [subject, setSubject] = useState(notice.subject);
  const [body, setBody] = useState(notice.body);
  const [copied, setCopied] = useState(false);
  const dirty = subject !== notice.subject || body !== notice.body;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${subject}\n\n${body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch { setCopied(false); }
  };
  return (
    <li>
      <div className="k-fila-c">
        <b className="h-crece">{notice.step_label} <span className="k-t3 num">{dateShort(String(notice.ts).slice(0, 10))}</span></b>
        <span className="h-ins">{NOTICE_STATE[notice.state] || notice.state}</span>
      </div>
      {notice.state === "draft" ? (
        <div className="mt-2 grid gap-2">
          <Field label="Asunto"><input className="h-campo" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={300} /></Field>
          <Field label="Texto"><textarea className="h-campo" rows={8} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
          {notice.error && <p className="h-error">No salió: {notice.error}</p>}
          <div className="k-fila-c">
            <button type="button" className="h-btn" onClick={() => onSend(notice, { subject, body })} disabled={busy}>Enviar</button>
            <button type="button" className="h-btn" onClick={() => onSave(notice, { subject, body })} disabled={busy || !dirty}>Guardar texto</button>
            <button type="button" className="h-btn" onClick={copy}>{copied ? "Copiado" : "Copiar"}</button>
            <button type="button" className="h-btn h-btn-0" onClick={() => onDiscard(notice)} disabled={busy}>Descartar</button>
          </div>
        </div>
      ) : (
        <div className="mt-1">
          <div>{notice.subject}</div>
          <pre className="h-sub mt-1 whitespace-pre-wrap">{notice.body}</pre>
        </div>
      )}
    </li>
  );
}

function Payments({ invoice, payments, busy, onRecord, onUnlink }) {
  const language = familyLanguage();
  const en = language === "en";
  const [choosing, setChoosing] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!choosing) return;
    let active = true;
    setSearch(null);
    const timer = setTimeout(async () => {
      try {
        const { items } = await api.receivables.paymentCandidates(invoice.id, query);
        if (active) setSearch({ items });
      } catch {
        if (active) setSearch({ error: true });
      }
    }, query ? 180 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [choosing, invoice.id, invoice.remaining_cents, query, retry]);

  return (
    <section className="k-parte" aria-label={en ? "Payments" : "Abonos"}>
      <header>
        <h3>{en ? "Payments" : "Abonos"}</h3>
        {invoice.remaining_cents > 0 && <button type="button" className="h-btn h-btn-s" aria-expanded={choosing}
          onClick={() => setChoosing((open) => !open)}>{choosing ? (en ? "Close search" : "Cerrar búsqueda") : (en ? "Link income" : "Vincular ingreso")}</button>}
      </header>
      <div className="h-dato k-par"><span>{en ? "Collected" : "Cobrado"}</span><span className="num">{invoice.paid_amount}</span></div>
      <div className="h-dato k-par"><span>{en ? "Outstanding" : "Por cobrar"}</span><b className="num">{invoice.remaining_amount}</b></div>
      {payments.length > 0 && <ul className="k-lista">
        {payments.map((payment) => (
          <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0">
              {payment.path ? <a className="k-link font-semibold" href={payment.path}>
                {payment.counterparty || (en ? "Open income" : "Abrir ingreso")}
              </a> : <span>{en ? "Deleted movement" : "Movimiento eliminado"}</span>}
              <span className="h-sub block">{[dateShort(payment.date), payment.account].filter(Boolean).join(", ")}</span>
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <span className="income num">{payment.amount}</span>
              <button type="button" className="h-btn h-btn-0 h-btn-s" disabled={busy}
                aria-label={`${en ? "Unlink payment" : "Desvincular abono"} ${payment.amount}`}
                onClick={() => onUnlink(payment.id, language)}>{en ? "Unlink" : "Desvincular"}</button>
            </div>
          </li>
        ))}
      </ul>}
      {choosing && invoice.remaining_cents > 0 && <div className="space-y-2 mt-2">
        <label className="block">
          <span className="k-et">{en ? "Search income" : "Buscar ingresos"}</span>
          <input type="search" className="h-campo w-full" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={en ? "Name, account or date" : "Nombre, cuenta o fecha"} />
        </label>
        {!search ? <p className="h-sub" role="status">{en ? "Loading income…" : "Cargando ingresos…"}</p>
          : search.error ? <p className="h-sub" role="alert">
            {en ? "Income could not be loaded." : "No se pudieron cargar los ingresos."}{" "}
            <button type="button" className="k-link" onClick={() => setRetry((n) => n + 1)}>{en ? "Retry" : "Reintentar"}</button>
          </p>
          : !search.items.length ? <p className="h-sub" role="status">{en ? "No matching income available." : "No hay ingresos disponibles que encajen."}</p>
          : <ul className="max-h-64 overflow-auto k-lista">
            {search.items.map((payment) => <ApplyPaymentAmount key={payment.entry_id} cents={payment.amount_cents}
              amount={payment.amount} action={en ? "Link" : "Vincular"} submitLabel={en ? "Link income" : "Vincular ingreso"}
              busy={busy} onApply={async (amount) => {
                const result = await onRecord(payment.entry_id, amount, language);
                if (result) setChoosing(false);
                return result;
              }}>
              <span className="min-w-0">
                <span className="font-semibold">{payment.counterparty || payment.note || (en ? "Income" : "Ingreso")}</span>
                <span className="h-sub block">{dateShort(payment.date)}, {payment.account}</span>
                <span className="h-sub block">{en ? "Available" : "Disponible"} {payment.available_amount}</span>
              </span>
            </ApplyPaymentAmount>)}
          </ul>}
      </div>}
    </section>
  );
}

/** Income that may pay an invoice: the person says whether it does. */
function MaybePaid({ list, act, busy, withClient }) {
  if (!list.length) return null;
  return (
    <ul className="k-lista">{list.map((p) => (
      <li key={p.id}>
        <div>{withClient && <><b translate="no">{p.client}</b>, </>}<span translate="no">{p.counterparty || "Sin concepto"}</span>, <span className="num">{p.amount}</span>, {dateShort(p.entry_date || p.date)}</div>
        <div className="k-fila-c"><span className="h-sub h-crece" translate="no">{p.incompatibility_reason || p.reason}</span>
          {!p.incompatibility && <button type="button" className="h-btn h-btn-s" disabled={busy} onClick={() => act(() => api.receivables.acceptProposal(p.id), "Cobrada. Hay un agradecimiento en borradores.")}>Es este</button>}
          <button type="button" className="h-btn h-btn-0 h-btn-s" disabled={busy} onClick={() => act(() => api.receivables.dismissProposal(p.id), "Descartado.")}>No</button></div>
      </li>))}</ul>
  );
}

/** What hangs from an invoice: its payments, the income that may be it and the notices to the client. */
function Life({ invoice, act, busy, version }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    api.receivables.get(invoice.id).then((d) => { if (alive) { setData(d); setError(null); } }).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [invoice.id, version]);
  if (error) return <p className="h-error" role="alert">{error}</p>;
  if (!data) return <span className="h-carga" role="status">Cargando</span>;
  const r = data.receivable;
  const maybe = data.proposals.filter((p) => p.state === "pending");
  return <>
    <Payments invoice={r} payments={data.payments} busy={busy}
      onRecord={(entryId, amount, language) => act(() => api.receivables.recordPayment(r.id, entryId, amount, language), "Ingreso vinculado.")}
      onUnlink={(paymentId, language) => act(() => api.receivables.unlinkPayment(r.id, paymentId, language), "Abono desvinculado.")} />
    {maybe.length > 0 && <section className="k-parte"><header><h3>Puede haberse cobrado</h3></header><MaybePaid list={maybe} act={act} busy={busy} /></section>}
    {(data.notices.length > 0 || r.status === "overdue") && <section className="k-parte"><header><h3>Avisos al cliente</h3></header>
      {!r.email && <p className="k-t2">Sin su correo no se pueden enviar.</p>}
      <ul className="k-lista">{data.notices.map((n) => (
        <NoticeCard key={n.id} notice={n} busy={busy}
          onSave={(notice, patch) => act(() => api.receivables.editNotice(notice.id, patch), "Texto guardado.")}
          onSend={(notice, patch) => act(async () => {
            if (patch.subject !== notice.subject || patch.body !== notice.body) await api.receivables.editNotice(notice.id, patch);
            const out = await api.receivables.sendNotice(notice.id);
            if (!out.sent) throw new Error(`No se pudo enviar: ${out.error}. El texto queda listo para copiar.`);
            return out;
          }, "Aviso enviado.")}
          onDiscard={(notice) => act(() => api.receivables.discardNotice(notice.id), "Aviso descartado.")} />))}</ul></section>}
  </>;
}

function Terms({ settings, save, busy }) {
  const days = (key) => ({ className: "h-campo num", inputMode: "numeric", defaultValue: settings[key], onBlur: (e) => { const n = Number(e.target.value); if (e.target.value.trim() && Number.isInteger(n) && n !== settings[key]) save({ [key]: n }); } });
  return (
    <div>
      <div className="k-forma">
        <Field label="Primer aviso, días"><input {...days("step1_days")} /></Field>
        <Field label="Segundo aviso, días"><input {...days("step2_days")} /></Field>
        <Field label="Avisarme a mí, días"><input {...days("escalate_days")} /></Field>
        <Field label="Tono"><select className="h-sel" value={settings.tone} onChange={(e) => save({ tone: e.target.value })}>{Object.entries(TONE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Firma" className="k-todo"><input className="h-campo" defaultValue={settings.signature} maxLength={120} onBlur={(e) => { const v = e.target.value.trim(); if (v !== settings.signature) save({ signature: v }); }} /></Field>
      </div>
      <label className="k-opcion"><input type="checkbox" role="switch" className="h-int" checked={settings.auto_draft} onChange={(e) => save({ auto_draft: e.target.checked })} />Preparar los avisos cada mañana</label>
      <label className="k-opcion"><input type="checkbox" role="switch" className="h-int" checked={Boolean(settings.auto_send)} disabled={busy} onChange={(e) => save({ auto_send: e.target.checked })} />Enviarlos sin preguntar, desde mi correo</label>
    </div>
  );
}

export default function Cobros() {
  const { notify } = useApp();
  const [data, setData] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [maybe, setMaybe] = useState([]);
  const [failed, setFailed] = useState(null);
  const [version, setVersion] = useState(0);
  const [run, busy] = useAction(notify);
  const [adding, setAdding] = useState(false);
  const [terms, setTerms] = useState(false);
  const [id, choose] = useSelected("receivable");
  const [sort, setSort] = useState({ key: "due_date", order: "asc" });
  const addressedQuery = useAddressParam("q");
  const addressedStatus = useAddressParam("status");
  const statusFromAddress = Object.hasOwn(STATUS, addressedStatus) ? addressedStatus : "";
  const [filter, setFilter] = useState(statusFromAddress);
  const [query, setQuery] = useState(addressedQuery);
  useEffect(() => { setQuery(addressedQuery); setFilter(statusFromAddress); }, [addressedQuery, statusFromAddress]);
  const load = useCallback(async () => {
    try {
      const [list, d, p] = await Promise.all([api.receivables.list(), api.receivables.drafts(), api.receivables.proposals()]);
      setData(list); setDrafts(d.drafts); setMaybe(p.proposals); setFailed(null); setVersion((n) => n + 1);
    } catch (e) { setFailed(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useCopilotRefresh(() => { load(); });
  const act = async (fn, text) => { const out = await run(fn, text); if (out) await load(); return out; };

  const create = async (values) => {
    const { issued_date, ...rest } = trimmed(values);
    const out = await act(() => api.receivables.create({ ...rest, issued_date: issued_date || undefined }), "Factura añadida.");
    if (out) { setAdding(false); choose(out.id || out.receivable?.id || ""); }
    return !!out;
  };
  const remove = async (r) => { if (await act(() => api.receivables.remove(r.id), "Factura borrada.")) choose(""); };
  const check = async () => {
    const out = await run(() => api.receivables.check(), null);
    if (!out) return;
    const sent = out.drafts.filter((d) => d.delivery?.sent).length, left = out.drafts.length - sent, mine = out.escalated.length;
    notify({ kind: "ok", text: [left && (left === 1 ? "1 aviso preparado" : `${left} avisos preparados`), sent && (sent === 1 ? "1 enviado" : `${sent} enviados`), mine && (mine === 1 ? "1 para ti" : `${mine} para ti`)].filter(Boolean).join(", ") || "No hay nada nuevo que reclamar." });
    await load();
  };
  const sweep = async () => {
    const out = await run(() => api.receivables.sweep(), null);
    if (out) { notify({ kind: "ok", text: out.proposals.length ? `${out.proposals.length} ingresos pueden ser facturas.` : "Ningún ingreso casa con una factura." }); await load(); }
  };

  const all = data?.receivables || [];
  const rows = useMemo(() => {
    const key = { due_date: "due_date", client: "client", amount: "amount_cents", days: "days_overdue", status: "status" }[sort.key] || "due_date";
    return filterReceivables(all, { status: filter, q: query.trim() }).sort((a, b) => {
      const x = a[key], y = b[key];
      return (sort.order === "desc" ? -1 : 1) * (typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "es"));
    });
  }, [all, filter, query, sort]);
  const chosen = all.find((r) => r.id === id);
  const proposals = useProposals(chosen ? `hoard://ledger/receivable/${chosen.id}` : "");
  const paid = (r) => act(() => api.receivables.paid(r.id), "Factura cobrada.");
  const menu = (r) => r && [
    r.status !== "paid" && { label: "Marcar cobrada", icon: "ok", run: () => paid(r) },
    (r.status === "pending" || r.status === "overdue") && { label: "Dejar de reclamar", icon: "reloj", run: () => act(() => api.receivables.pause(r.id, true), "Cobro en pausa.") },
    r.status === "paused" && { label: "Volver a reclamar", icon: "girar", run: () => act(() => api.receivables.pause(r.id, false), "Cobro reanudado.") },
    { label: "Copiar dirección", icon: "copiar", run: () => copyAddress(`hoard://ledger/receivable/${r.id}`, notify) },
    null,
    { label: "Borrar", icon: "papelera", danger: true, keys: "Supr", run: () => remove(r) },
  ].filter((x) => x !== false);
  const count = (status) => all.filter((r) => r.status === status).length;
  const side = <SideGroup title="Facturas">
    <SideRow here={!filter} n={all.length} onClick={() => setFilter("")}>Todas</SideRow>
    {Object.entries(MANY).map(([key, label]) => <SideRow key={key} here={filter === key} n={count(key)} alert={key === "overdue" && count(key) > 0} onClick={() => setFilter(filter === key ? "" : key)}>{label}</SideRow>)}
  </SideGroup>;
  const s = data?.summary;
  return (
    <Page title="Cobros" wide side={side} tools={<input type="search" className="h-campo h-crece" style={{ maxWidth: 240 }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cliente, referencia o concepto" aria-label="Buscar facturas" />}
      actions={<><MenuButton label="Más" items={[{ label: "Preparar los avisos ahora", icon: "correo", run: check }, { label: "Buscar los cobros en los ingresos", icon: "buscar", run: sweep }, { label: "Plazos y tono de los avisos", icon: "ajustes", run: () => setTerms(true) }]} />
        <button type="button" className="h-btn h-btn-1" aria-label="Nueva factura" onClick={() => setAdding(true)}><Icon16 n="mas" /><span className="k-no-m">Nueva factura</span></button></>}
      inspector={chosen ? (
        <RecordForm key={chosen.id} id={chosen.id} initial={formOf(chosen)} fields={FIELDS} editor={{ kind: "receivable-form" }} busy={busy} title={chosen.client} items={() => menu(chosen)} onClose={() => choose("")} proposals={proposals}
          onSave={async (values) => !!(await act(() => api.receivables.update(chosen.id, trimmed(values)), "Factura guardada."))}
          foot={chosen.status !== "paid" ? <><span className="h-crece k-t2">{chosen.days_overdue > 0 ? `${chosen.days_overdue} días de retraso` : ""}</span><button type="button" className="h-btn h-btn-1" onClick={() => paid(chosen)} disabled={busy}>Marcar cobrada</button></> : <span className="k-t2">Cobrada el {dateLabel(chosen.paid_date)}</span>}>
          {hasFamilyUri(`${chosen.notes} ${chosen.payment_terms}`) && <FamilyLinks as="p" key={chosen.notes} translate="no">{chosen.notes} {chosen.payment_terms}</FamilyLinks>}
          <Life invoice={chosen} act={act} busy={busy} version={version} />
        </RecordForm>
      ) : id && data && <Missing onClose={() => choose("")} />}>
      {failed && <p role="alert" className="h-error">No se pudieron leer: {failed} <button type="button" className="k-link" onClick={load}>Reintentar</button></p>}
      {s && all.length > 0 && <div className="k-cifras">
        <div><span>Por cobrar</span><b>{s.pending}</b></div>
        {s.counts.overdue > 0 && <div><span>Vencido</span><b className="k-malo">{s.overdue}</b></div>}
        <div><span>Cobrado este mes</span><b className="income">{s.paid}</b></div>
      </div>}
      {rows.length > 0 && <Records label="Facturas" rows={rows} id={id} onChoose={choose} kind="receivable" type="expense" titleOf={(r) => r.client} menu={menu} onDelete={remove} sort={sort}
        onSort={(key) => setSort((now) => ({ key, order: now.key === key && now.order === "asc" ? "desc" : "asc" }))}
        columns={[
          { key: "client", name: "Cliente", cell: (r) => <span className="k-corta" translate="no">{r.client}<span className="k-t3 k-tras">{[r.concept, r.reference].filter(Boolean).join(", ")}</span></span> },
          { key: "due_date", name: "Vence", cls: "num", width: 110, narrow: 70, cell: (r) => dateShort(r.due_date) },
          { key: "days", name: "Retraso", cls: "k-dk", width: 110, cell: (r) => (r.status !== "paid" && r.days_overdue > 0 ? <span className="k-malo">{r.days_overdue === 1 ? "1 día" : `${r.days_overdue} días`}</span> : "") },
          { key: "status", name: "Estado", cls: "k-dk", width: 150, cell: (r) => <>{STATUS[r.status] || r.status}{r.drafts_count > 0 && <span className="k-t3">, aviso listo</span>}</> },
          { key: "amount", name: "Importe", cls: "h-num num", width: 150, narrow: 110, cell: (r) => <><b className="k-t1">{r.amount}</b>{r.paid_cents > 0 && r.remaining_cents > 0 && <span className="k-t-doble">quedan {r.remaining_amount}</span>}</> },
        ]} />}
      {data && !rows.length && <Empty text={query.trim() || filter ? "Ninguna factura con esos filtros" : "Todavía no hay facturas"} action={query.trim() || filter ? <button type="button" className="h-btn" onClick={() => { setQuery(""); setFilter(""); }}>Verlas todas</button> : <button type="button" className="h-btn" onClick={() => setAdding(true)}>Nueva factura</button>} />}
      {(drafts.length > 0 || maybe.length > 0) && <div className="k-hoja-n k-dos">
        <div>{drafts.length > 0 && <Section title="Avisos por enviar"><ul className="k-lista">{drafts.map((d) => (
          <li key={d.id}><div><button type="button" className="k-link" onClick={() => { setFilter(""); choose(d.receivable_id); }} translate="no">{d.client}</button>, <span className="num">{d.amount}</span></div>
            <div className="k-fila-c"><span className="h-sub h-crece">{d.step_label}</span>
              <button type="button" className="h-btn h-btn-s" disabled={busy} onClick={async () => { const out = await run(() => api.receivables.sendNotice(d.id), null); if (out) { notify({ kind: out.sent ? "ok" : "error", text: out.sent ? "Aviso enviado." : `No se pudo enviar: ${out.error}` }); await load(); } }}>Enviar</button>
              <button type="button" className="h-btn h-btn-0 h-btn-s" disabled={busy} onClick={() => act(() => api.receivables.discardNotice(d.id), "Aviso descartado.")}>Descartar</button></div></li>))}</ul></Section>}</div>
        <div>{maybe.length > 0 && <Section title="Pueden haberse cobrado"><MaybePaid list={maybe} act={act} busy={busy} withClient /></Section>}</div>
      </div>}
      <Modal open={adding} title="Nueva factura" onClose={() => setAdding(false)}>
        <RecordForm initial={{ client: "", concept: "", amount: "", due_date: "", issued_date: today(), reference: "", email: "", payment_link: "", payment_terms: "", notes: "" }} fields={FIELDS} editor={{ kind: "receivable-new" }} busy={busy} submit="Añadir" onCancel={() => setAdding(false)} onSave={create} />
      </Modal>
      <Modal open={terms && !!data} title="Plazos y tono de los avisos" onClose={() => setTerms(false)} wide>
        {data && <Terms settings={data.settings} busy={busy} save={(patch) => act(() => api.receivables.saveSettings(patch), "Guardado.")} />}
        <div className="h-pie"><button type="button" className="h-btn" onClick={() => setTerms(false)}>Cerrar</button></div>
      </Modal>
    </Page>
  );
}
