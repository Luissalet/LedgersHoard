import React, { useCallback, useEffect, useState } from "react";
import { Icon16, MenuButton } from "../components/kit.jsx";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { useAddressParam } from "../components/FamilyArrival.jsx";
import { Datum, Page, Section, Empty, Modal, Field, MonthPicker, useAction } from "../components/ui.jsx";
import { centsToText, dateShort, monthEnd, monthLabel, thisMonth, today } from "../format.js";
import { useCopilotContext, useCopilotRefresh } from "../copilot-hooks.js";
import { english } from "../i18n.js";
import ChargeExplanation from "../components/ChargeExplanation.jsx";

const KIND_LABEL = { charge: "Cobro", refund: "Reembolso", upcoming: "Próximo cobro", cancel: "Cancelación", failed: "Pago fallido", noise: "Sin interés" };

function clock(ts) {
  if (!ts) return "—";
  const d = new Date(typeof ts === "number" ? ts * 1000 : ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(english() ? "en-GB" : "es-ES", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function Reading({ status, source, onSettings, accounts }) {
  const s = status.settings;
  const [interval, setMinutes] = useState(String(s.interval_min));
  useEffect(() => setMinutes(String(s.interval_min)), [s.interval_min]);
  const [above, setAbove] = useState(String(s.review_above));
  useEffect(() => setAbove(String(s.review_above)), [s.review_above]);
  const saveAbove = () => {
    const n = Number(String(above).replace(",", "."));
    if (Number.isFinite(n) && n >= 0 && n <= 1000000 && n !== s.review_above) onSettings({ review_above: n });
    else setAbove(String(s.review_above));
  };
  const saveInterval = () => {
    const n = Number(interval);
    if (Number.isInteger(n) && n >= 2 && n <= 1440 && n !== s.interval_min) onSettings({ interval_min: n });
    else setMinutes(String(s.interval_min));
  };
  const flag = (key, label) => <label className="k-opcion"><input type="checkbox" role="switch" className="h-int" checked={s[key]} onChange={(e) => onSettings({ [key]: e.target.checked })} />{label}</label>;
  return (
    <div>
      <Datum as="div" label="Buzón" tall><span>{!source ? "Comprobando" : source.ok ? <span translate="no">{(source.accounts || []).map((a) => a.user || a.account).filter(Boolean).join(", ") || "Conectado"}</span> : <span className="k-malo">{source.error || "No responde"}</span>}</span></Datum>
      <Datum label="Se lee por"><select className="h-sel" value={s.source || "auto"} onChange={(e) => onSettings({ source: e.target.value })}><option value="auto">Lo que haya</option><option value="hub">El Hub</option><option value="faustus">Faustus</option></select></Datum>
      <Datum label="Cuenta"><select className="h-sel" value={s.account} onChange={(e) => onSettings({ account: e.target.value })}><option value="">La única que haya</option>{accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id} translate="no">{a.name}</option>)}</select></Datum>
      <Datum label="Cada"><span className="k-fila-c"><input className="h-campo num" style={{ width: 72 }} inputMode="numeric" value={interval} onChange={(e) => setMinutes(e.target.value)} onBlur={saveInterval} onKeyDown={(e) => e.key === "Enter" && saveInterval()} /><span className="k-t2">minutos</span></span></Datum>
      <Datum label="Preguntar desde"><span className="k-fila-c"><input className="h-campo num" style={{ width: 72 }} inputMode="decimal" value={above} onChange={(e) => setAbove(e.target.value)} onBlur={saveAbove} onKeyDown={(e) => e.key === "Enter" && saveAbove()} /><span className="k-t2">€, 0 para no preguntar</span></span></Datum>
      {flag("enabled", "Leer solo")}{flag("auto_record", "Apuntar los cobros claros")}{flag("toast", "Avisar en Windows")}{flag("hub", "Avisar a las demás apps")}
    </div>
  );
}

function ReviewItem({ item, accounts, categories, onAccept, onIgnore, onRemove, busy }) {
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState(false);
  const [form, setForm] = useState(() => ({
    account: "", category: "", amount: item.amount_cents != null && !item.foreign ? centsToText(item.amount_cents) : "", date: item.date || "", merchant: item.merchant || "",
  }));
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const accept = () => {
    if (item.foreign && !form.amount.trim()) { setOpen(true); setAsk(true); return; }        // the mail says dollars: only the bank knows the euros
    const overrides = {};
    for (const [k, v] of Object.entries(form)) if (String(v).trim()) overrides[k] = String(v).trim();
    onAccept(item, overrides);
  };
  return (
    <li>
      <div className="k-fila-c">
        <b translate={item.merchant ? "no" : undefined}>{item.merchant || "Comercio sin identificar"}</b>
        <span className="h-ins">{item.order_cancel ? "Pedido cancelado" : KIND_LABEL[item.kind] || item.kind}</span>{item.subscription && <span className="h-ins">Suscripción</span>}
        <span className="h-crece" /><span className="k-t3 num">{(item.kind === "cancel" ? item.entry?.date : item.date) ? dateShort(item.kind === "cancel" ? item.entry.date : item.date) : "Sin fecha"}</span>
        <b className="num">{(item.kind === "cancel" ? item.entry?.amount : item.amount) || ""}</b>
      </div>
      <p className="k-t2 k-corta" title={item.subject} translate="no">{item.subject}</p>
      {item.review_reasons?.length > 0 && <p className="k-t2">{item.review_reasons.map((r, i) => <React.Fragment key={r}>{i > 0 && ", "}<span>{r}</span></React.Fragment>)}</p>}
      {item.possible_duplicates?.length > 0 && (
        <p className="k-malo">
          Otro correo trae el mismo importe: {item.possible_duplicates.map((d) => `${d.merchant || "Sin nombre"} (${d.date ? dateShort(d.date) : "sin fecha"})`).join(", ")}.
        </p>
      )}
      {item.possible_entry && (
        <p className="k-malo">
          Ya hay un movimiento con ese importe: {item.possible_entry.counterparty || "(sin concepto)"}, {dateShort(item.possible_entry.date)}{item.possible_entry.account ? `, ${item.possible_entry.account}` : ""}. <a className="k-link" href={`#/movimientos?tx=${encodeURIComponent(item.possible_entry.id)}`}>Verlo</a>
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {item.kind === "cancel" ? (
          <>
            {item.cancels_message_id && <button type="button" className="h-btn h-btn-x" onClick={() => onRemove(item)} disabled={busy}>Quitar el movimiento</button>}
            <button type="button" className="h-btn" onClick={() => onIgnore(item)} disabled={busy}>Dejarlo como está</button>
          </>
        ) : (
          <>
            <button type="button" className="h-btn" onClick={accept} disabled={busy}>Apuntar</button>
            <button type="button" className="h-btn h-btn-0" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Cerrar" : "Corregir antes"}</button>
            <button type="button" className="h-btn h-btn-0" onClick={() => onIgnore(item)} disabled={busy}>Ignorar</button>
          </>
        )}
      </div>
      {open && item.kind === "charge" && <div className="mt-3"><ChargeExplanation messageId={item.message_id} /></div>}
      {open && item.kind !== "cancel" && (
        <div className="k-forma mt-2 mb-2">
          <Field label="Comercio"><input className="h-campo" value={form.merchant} onChange={set("merchant")} /></Field>
          <Field label={item.foreign ? `Cobró el banco, en ${item.account_currency}` : "Importe"}><input key={ask ? "ask" : "amount"} className="h-campo num" inputMode="decimal" value={form.amount} onChange={set("amount")} placeholder={item.foreign ? "" : "12,99"} autoFocus={ask} /></Field>
          <Field label="Fecha"><input type="date" className="h-campo" value={form.date} onChange={set("date")} /></Field>
          <Field label="Cuenta">
            <select className="h-sel" value={form.account} onChange={set("account")}>
              <option value="">La de los cobros</option>
              {accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          <Field label="Categoría">
            <select className="h-sel" value={form.category} onChange={set("category")}>
              <option value="">Automática</option>
              {categories.filter((c) => c.kind === "expense" && !c.archived).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </div>
      )}
    </li>
  );
}

/** A bill a mail asks to pay: its day, and one button for when it is paid. */
function Bill({ item, accounts, onPaid, onIgnore, busy }) {
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState("");
  const late = item.due_date < today();
  const open = accounts.filter((a) => !a.archived);
  const paid = (e) => { e.preventDefault(); onPaid(item, { ...(item.amount_cents == null ? { amount } : {}), ...(account ? { account } : {}) }); };
  return (
    <li>
      <div className="k-fila-c"><b translate="no">{item.merchant || "Sin nombre"}</b>{item.order_ref && <span className="k-t3" translate="no">{item.order_ref}</span>}
        <span className="h-crece" /><span className={`num ${late ? "k-malo" : "k-t3"}`}>{late ? `Venció el ${dateShort(item.due_date)}` : `Hasta el ${dateShort(item.due_date)}`}</span><b className="num">{item.amount || ""}</b></div>
      <p className="k-t2 k-corta" title={item.subject} translate="no">{item.subject}</p>
      <form className="k-fila-c mt-2" onSubmit={paid}>
        {item.amount_cents == null && <input className="h-campo num" style={{ width: 96 }} inputMode="decimal" placeholder="12,50" aria-label="Importe" value={amount} onChange={(e) => setAmount(e.target.value)} required />}
        {open.length > 1 && <select className="h-sel" style={{ width: 180 }} aria-label="Pagada desde" value={account} onChange={(e) => setAccount(e.target.value)}><option value="">La cuenta del correo</option>{open.map((a) => <option key={a.id} value={a.id} translate="no">{a.name}</option>)}</select>}
        <button type="submit" className="h-btn" disabled={busy}>Ya está pagada</button>
        <button type="button" className="h-btn h-btn-0" onClick={() => onIgnore(item)} disabled={busy}>Ignorar</button>
      </form>
    </li>
  );
}

function PasteForm({ onPaste, onClose, busy }) {
  const [form, setForm] = useState({ from: "", subject: "", text: "" });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (await onPaste(form)) onClose(); }}>
      <Datum label="De"><input className="h-campo" value={form.from} onChange={set("from")} placeholder="Tienda <avisos@tienda.example>" /></Datum>
      <Datum label="Asunto"><input className="h-campo" value={form.subject} onChange={set("subject")} /></Datum>
      <Datum label="Texto" tall><textarea className="h-campo" rows={8} value={form.text} onChange={set("text")} required /></Datum>
      <div className="h-pie"><button type="button" className="h-btn" onClick={onClose}>Cancelar</button><button type="submit" className="h-btn h-btn-1" disabled={busy || !form.text.trim()}>Apuntar</button></div>
    </form>
  );
}

export default function Correo() {
  const { accounts, categories, refresh, notify } = useApp();
  const [month, setMonth] = useState(thisMonth());
  const [status, setStatus] = useState(null);
  const [source, setSource] = useState(null);
  const [review, setReview] = useState([]);
  const [bills, setBills] = useState([]);
  const [recorded, setRecorded] = useState([]);
  const [duplicates, setDuplicates] = useState([]);
  const [notes, setNotes] = useState([]);
  const asked = useAddressParam("leer");
  const [dialog, setDialog] = useState("");
  useEffect(() => { if (asked) setDialog("reading"); }, [asked]);
  const [run, busy] = useAction(notify);

  const load = useCallback(async () => {
    try {
      const [st, rv, bl, rc, du, nt] = await Promise.all([
        api.mail.status(), api.mail.review(), api.mail.bills(), api.mail.recorded(month), api.mail.messages({ state: "duplicate", limit: 20 }), api.mail.notifications(20),
      ]);
      setStatus(st); setReview(rv.messages); setBills(bl.bills); setRecorded(rc.messages); setDuplicates(du.messages.filter((m) => m.kind !== "bill")); setNotes(nt.notifications);
    } catch (e) {
      notify({ kind: "error", text: e.message });
    }
  }, [month, notify]);
  useEffect(() => { load(); }, [load]);
  useCopilotRefresh(() => { load(); });
  useCopilotContext(() => ({ view: { month, review_count: review.length } }));
  useEffect(() => {
    let alive = true;
    api.mail.status({ source: true }).then((s) => alive && setSource(s.source || { ok: false })).catch((e) => alive && setSource({ ok: false, error: e.message }));
    return () => { alive = false; };
  }, []);
  // Keep the page fresh while a scan runs in the background.
  useEffect(() => {
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const after = async () => { await Promise.all([load(), refresh()]); };
  const settings = async (patch) => { const out = await run(() => api.mail.saveSettings(patch)); if (out) await load(); };
  const scan = async () => {
    const out = await run(() => api.mail.scan({}));
    if (!out) return;
    if (!out.ok) notify({ kind: "error", text: out.error || "La lectura ha fallado." });
    else notify({ kind: "ok", text: `${out.scanned} correos leídos: ${out.recorded} apuntados, ${out.review} por revisar${out.bills ? `, ${out.bills} por pagar` : ""}, ${out.duplicates} repetidos.` });
    await after();
  };
  const accept = async (item, overrides) => { const out = await run(() => api.mail.accept({ message_id: item.message_id, ...overrides }), "Apuntado."); if (out) await after(); };
  const ignore = async (item) => { const out = await run(() => api.mail.ignore(item.message_id), "Ignorado."); if (out) await after(); };
  const undo = async (item) => {
    const out = await run(() => api.mail.undo(item.cancels_message_id || item.message_id), "Movimiento borrado.");
    if (out) await after();
  };
  const paste = async (form) => {
    const out = await run(() => api.mail.paste({ ...form, from: form.from || "" }));
    if (!out) return false;
    notify({ kind: "ok", text: out.mail?.state === "recorded" ? "Recibo apuntado." : out.mail?.state === "review" ? "Recibo por revisar." : out.mail?.state === "unpaid" ? "Factura por pagar." : "No hay ningún cobro en ese texto." });
    await after();
    return true;
  };

  const last = status?.last_run, scanning = busy || status?.scanning;
  const problem = status?.account_problem || (last && !last.ok ? `La última lectura falló: ${last.error}` : source && !source.ok ? source.error || "El correo no responde." : "");
  return (
    <Page title="Correo" tools={<MonthPicker value={month} onChange={setMonth} />}
      status={last ? <span>Leído el {clock(last.ts)}{status.settings.enabled && status.next_scan_ts ? `, otra vez el ${clock(status.next_scan_ts)}` : ""}</span> : status ? <span>Sin leer todavía</span> : undefined}
      notice={problem && <div className="h-aviso" role="status"><span className="h-crece">{problem[0].toUpperCase() + problem.slice(1)}</span><button type="button" className="h-btn h-btn-0 h-btn-s" onClick={() => setDialog("reading")}>Arreglar</button></div>}
      actions={<><MenuButton label="Más" items={[{ label: "Pegar un recibo", icon: "copiar", run: () => setDialog("paste") }, { label: "Cómo se lee el correo", icon: "ajustes", run: () => setDialog("reading") }]} />
        <button type="button" className="h-btn h-btn-1" onClick={scan} disabled={scanning || !status?.settings.enabled}><Icon16 n="correo" />{scanning ? "Leyendo" : "Leer ahora"}</button></>}>
      {!status ? <span className="h-carga" role="status">Cargando</span> : <>
        {review.length > 0 && <Section title="Por revisar"><ul className="k-lista">{review.map((m) => <ReviewItem key={m.message_id} item={m} accounts={accounts} categories={categories} onAccept={accept} onIgnore={ignore} onRemove={undo} busy={busy} />)}</ul></Section>}
        {bills.length > 0 && <Section title="Por pagar"><ul className="k-lista">{bills.map((b) => <Bill key={b.message_id} item={b} accounts={accounts} onPaid={accept} onIgnore={ignore} busy={busy} />)}</ul></Section>}
        <Section title={`Apuntado en ${monthLabel(month)}`} aside={recorded.length > 0 && <a className="h-btn h-btn-0 h-btn-s" href={`#/movimientos?${new URLSearchParams({ from: `${month}-01`, to: monthEnd(month) })}`}>Ver el mes</a>}>
          {recorded.length ? <div className="k-rueda-x"><table className="h-tabla">
            <thead><tr><th>Fecha</th><th>Comercio</th><th className="k-dk">Categoría</th><th className="k-dk">Cuenta</th><th className="r">Importe</th><th /></tr></thead>
            <tbody>{recorded.map((m) => (
              <tr key={m.message_id}><td className="num">{dateShort(m.entry?.date || m.date)}</td>
                <td title={m.subject}><a className="k-link" href={`#/movimientos?${m.entry?.id ? `tx=${encodeURIComponent(m.entry.id)}` : new URLSearchParams({ text: m.merchant || "", from: `${month}-01` })}`} translate="no">{m.entry?.counterparty || m.merchant}</a>{m.matched_bank && <span className="k-t3"> también en el banco</span>}</td>
                <td className="k-dk" translate="no">{m.entry?.category}</td><td className="k-dk" translate="no">{m.entry?.account}</td><td className="r num">{m.entry?.amount || m.amount}</td>
                <td className="r"><button type="button" className="h-btn h-btn-0 h-btn-s" onClick={() => undo(m)} disabled={m.matched_bank} title={m.matched_bank ? "Ya está en el extracto del banco: bórralo en Movimientos" : undefined}>Quitar</button></td></tr>))}</tbody>
          </table></div> : <Empty text="Nada leído del correo este mes" />}
        </Section>
        {(duplicates.length > 0 || notes.length > 0) && <div className="k-dos">
          <div>{notes.length > 0 && <Section title="Avisos"><ul className="k-lista">{notes.map((n) => <li key={n.id}><div className="k-fila-c"><b className={`h-crece ${n.severity === "high" ? "k-malo" : ""}`} translate="no">{n.title}</b><span className="k-t3 num">{clock(n.ts)}</span></div>{n.body && <p className="k-t2" translate="no">{n.body}</p>}</li>)}</ul></Section>}</div>
          <div>{duplicates.length > 0 && <Section title="Ya estaban apuntados"><ul>{duplicates.map((m) => <li key={m.message_id} className="h-dato k-par"><span title={m.subject} translate="no">{m.merchant || m.subject}</span><span className="num">{[m.amount, m.date ? dateShort(m.date) : ""].filter(Boolean).join(", ")}</span></li>)}</ul></Section>}</div>
        </div>}
      </>}
      <Modal open={dialog === "paste"} wide title="Pegar un recibo" onClose={() => setDialog("")}><PasteForm onPaste={paste} busy={busy} onClose={() => setDialog("")} /></Modal>
      <Modal open={dialog === "reading" && !!status} title="Cómo se lee el correo" onClose={() => setDialog("")}>{status && <Reading status={status} source={source} onSettings={settings} accounts={accounts} />}
        <div className="h-pie"><button type="button" className="h-btn" onClick={() => setDialog("")}>Cerrar</button></div></Modal>
    </Page>
  );
}
