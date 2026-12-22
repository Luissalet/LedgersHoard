import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, together } from "../api.js";
import { useApp } from "../context.js";
import { AccountSelect, CategorySelect, EntryForm, NewEntryRow, emptyDraft, signedText } from "../components/EntryRow.jsx";
import EntryDetail from "../components/EntryDetail.jsx";
import EntryDocumentsDialog from "../components/EntryDocumentsDialog.jsx";
import EntryRepeatDialog from "../components/EntryRepeatDialog.jsx";
import Frame, { SideGroup, SideRow } from "../components/Frame.jsx";
import { onScreen } from "../components/Gestures.jsx";
import { Icon16, Menu, MenuButton } from "../components/kit.jsx";
import PaymentLookup from "../components/PaymentLookup.jsx";
import { useProposals } from "../components/ProposalMarks.jsx";
import SplitDialog from "../components/SplitDialog.jsx";
import { Datum, Modal, useAction } from "../components/ui.jsx";
import { addMonths, dateShort, formatCents, monthEnd, monthLabel, thisMonth, today } from "../format.js";
import { useCopilotContext, useCopilotRefresh } from "../copilot-hooks.js";

const PAGE_SIZE = 100;
const KEYS = ["from", "to", "account", "category", "text", "tag", "sort", "order"];
const EMPTY = { items: [], total: 0, sums: [], nextOffset: null };
const phone = () => window.matchMedia("(max-width: 760px)").matches;
const uriOf = (id) => `hoard://ledger/tx/${id}`;
const monthStart = () => `${thisMonth()}-01`;

/** #/movimientos?text=Cinemar&from=2026-10-01&tx=<id>: what is listed and which movement is open beside it. */
function readHash() {
  const params = new URLSearchParams(window.location.hash.split("?")[1] || "");
  const given = {};
  for (const k of KEYS) if (params.has(k)) given[k] = params.get(k);
  return { given: Object.keys(given).length ? given : null, tx: params.get("tx") || "", adding: params.get("nuevo") || "", transfer: { from: params.get("de") || "", to: params.get("a") || "", amount: params.get("importe") || "" } };
}
function address(filter, tx) {
  const params = new URLSearchParams();
  for (const k of KEYS) if (filter[k] || (k === "from" && !filter.from)) params.set(k, filter[k] || "");
  if (tx) params.set("tx", tx);
  return `#/movimientos?${params}`;
}
const blankFilter = () => ({ from: monthStart(), to: "", account: "", category: "", text: "", tag: "", sort: "", order: "" });
const applied = (filter) => Object.fromEntries(Object.entries(filter).map(([k, v]) => [k, k === "tag" || k === "text" ? v.trim() : v]).filter(([, v]) => v));

function TransferForm({ accounts, initial, onDone, onClose, run, busy }) {
  const [form, setForm] = useState({ from: "", to: "", amount: "", date: today(), note: "", ...initial });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    const out = await run(() => api.transfer({ from_account_id: form.from, to_account_id: form.to, amount_cents: null, amount: form.amount, date: form.date, note: form.note }), "Traspaso registrado.");
    if (out) onDone();
  };
  return (
    <form onSubmit={submit}>
      <Datum label="De"><AccountSelect value={form.from} onChange={(v) => setForm((f) => ({ ...f, from: v }))} accounts={accounts} aria-label="De" required /></Datum>
      <Datum label="A"><AccountSelect value={form.to} onChange={(v) => setForm((f) => ({ ...f, to: v }))} accounts={accounts.filter((a) => a.id !== form.from)} aria-label="A" required /></Datum>
      <Datum label="Importe"><input className="h-campo num" inputMode="decimal" value={form.amount} onChange={set("amount")} required /></Datum>
      <Datum label="Fecha"><input type="date" className="h-campo" value={form.date} onChange={set("date")} required /></Datum>
      <Datum label="Nota"><input className="h-campo" value={form.note} onChange={set("note")} /></Datum>
      <div className="h-pie"><button type="button" className="h-btn" onClick={onClose}>Cancelar</button><button type="submit" className="h-btn h-btn-1" disabled={busy}>Traspasar</button></div>
    </form>
  );
}

function Side({ filter, setFilter, accounts, categories, tags, unitOf }) {
  const now = thisMonth(), before = addMonths(now, -1), year = now.slice(0, 4);
  const periods = [["Este mes", `${now}-01`, ""], ["El mes pasado", `${before}-01`, monthEnd(before)], ["Últimos tres meses", `${addMonths(now, -2)}-01`, ""], ["Este año", `${year}-01-01`, ""], ["Todo", "", ""]];
  const put = (patch) => setFilter((f) => ({ ...f, ...patch }));
  const flip = (key, value) => put({ [key]: filter[key] === value ? "" : value });
  const cats = (kind) => categories.filter((c) => c.kind === kind && (!c.archived || c.id === filter.category));
  return (
    <>
      <SideGroup title="Cuándo">
        {periods.map(([label, from, to]) => <SideRow key={label} here={filter.from === from && filter.to === to} onClick={() => put({ from, to })}>{label}</SideRow>)}
        <div className="k-fechas"><label><span>Desde</span><input type="date" className="h-campo" value={filter.from} onChange={(e) => put({ from: e.target.value })} /></label>
          <label><span>Hasta</span><input type="date" className="h-campo" value={filter.to} onChange={(e) => put({ to: e.target.value })} /></label></div>
      </SideGroup>
      <SideGroup title="Cuentas">
        {accounts.filter((a) => !a.archived || a.id === filter.account).map((a) => <SideRow key={a.id} own here={filter.account === a.id} n={formatCents(a.balance, unitOf(a.currency))} onClick={() => flip("account", a.id)}>{a.name}</SideRow>)}
      </SideGroup>
      <SideGroup title="Gastos">
        {cats("expense").map((c) => <SideRow key={c.id} own dot={c.color} here={filter.category === c.id} onClick={() => flip("category", c.id)}>{c.name}</SideRow>)}
        <SideRow dot="" here={filter.category === "none"} onClick={() => flip("category", "none")}>Sin categoría</SideRow>
      </SideGroup>
      <SideGroup title="Ingresos">{cats("income").map((c) => <SideRow key={c.id} own dot={c.color} here={filter.category === c.id} onClick={() => flip("category", c.id)}>{c.name}</SideRow>)}</SideGroup>
      {tags.length > 0 && <SideGroup title="Etiquetas">{tags.map((t) => <SideRow key={t.tag} own here={filter.tag === t.tag} n={t.count} onClick={() => flip("tag", t.tag)}>{t.tag}</SideRow>)}</SideGroup>}
    </>
  );
}

const COLUMNS = [["date", "Fecha", "", 92], ["concept", "Concepto", "", undefined], ["category", "Categoría", "k-dk", 168], ["account", "Cuenta", "k-dk", 148], ["amount", "Importe", "h-num", 124]];

export default function Movimientos() {
  const { accounts, categories, settings, refresh, notify, setPane } = useApp();
  const start = useMemo(readHash, []);
  const [filter, setFilter] = useState(() => ({ ...blankFilter(), ...(start.given || {}) }));
  const [stored, setResult] = useState(EMPTY);
  const [request, setRequest] = useState(null);
  const generation = useRef(0);
  const [tx, setTx] = useState(start.tx);
  const [open, setOpen] = useState(null);          // the movement beside the list, with what only its own page reads
  const [gone, setGone] = useState(false);
  const [picked, setPicked] = useState([]);
  const anchor = useRef("");
  const body = useRef(null);
  const [draft, setDraft] = useState(() => emptyDraft({ date: today(), account_id: accounts.find((a) => !a.archived)?.id || "", income: start.adding === "ingreso" }));
  const [adding, setAdding] = useState(start.adding === "gasto" || start.adding === "ingreso");
  const [dialog, setDialog] = useState(start.adding === "traspaso" ? { kind: "transfer", initial: start.transfer } : null);
  const [menu, setMenu] = useState(null);
  const [tags, setTags] = useState([]);
  const [run, busy] = useAction(notify);
  const active = accounts.filter((a) => !a.archived);
  const unitOf = useCallback((currency) => (currency === "EUR" ? settings?.currency_symbol || "€" : currency), [settings]);
  const currencyOf = useCallback((entry) => accounts.find((a) => a.id === entry?.account_id)?.currency || "EUR", [accounts]);
  const unit = useCallback((entry) => unitOf(currencyOf(entry)), [unitOf, currencyOf]);
  const queryKey = JSON.stringify(filter);
  const result = stored.key === queryKey ? stored : { ...stored, pending: true };
  const current = request?.key === queryKey ? request : null;
  const rows = stored.items;

  const fetchPage = useCallback(async (offset = 0, append = false) => {
    const ticket = ++generation.current;
    setRequest({ key: queryKey, loading: true, append });
    try {
      const page = await api.entries.list({ ...filter, limit: PAGE_SIZE, offset });
      if (ticket !== generation.current) return;
      setResult((previous) => ({ ...page, key: queryKey, filters: applied(filter), items: append && previous.key === queryKey ? [...previous.items, ...page.items] : page.items }));
      setRequest(null);
    } catch (e) {
      if (ticket === generation.current) setRequest({ key: queryKey, loading: false, append, offset, error: e.message });
    }
  }, [filter, queryKey]);
  const readOpen = useCallback(async () => {
    if (!tx) { setOpen(null); setGone(false); return; }
    try {
      const entry = await api.entries.get(tx);
      setOpen(entry); setGone(false);
    } catch (e) {
      setOpen(null); setGone(e.status === 404);
    }
  }, [tx]);
  const readTags = useCallback(() => api.entries.tags().then((r) => setTags(r.tags)).catch(() => {}), []);
  const load = useCallback(() => Promise.all([fetchPage(), readOpen(), readTags()]), [fetchPage, readOpen, readTags]);
  const again = useRef(load);
  again.current = load;
  useEffect(() => { const timer = setTimeout(() => fetchPage(), stored.key && filter.text ? 160 : 0); return () => { clearTimeout(timer); generation.current++; }; }, [fetchPage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { readOpen(); }, [readOpen]);
  useEffect(() => { readTags(); }, [readTags]);
  // Someone opened a movement by its address: the list goes to its month.
  const arrived = useRef(start.tx && !start.given ? start.tx : "");
  useEffect(() => {
    if (!open || arrived.current !== open.id) return;
    arrived.current = "";
    const month = open.date.slice(0, 7);
    if (month !== thisMonth()) setFilter({ ...blankFilter(), from: `${month}-01`, to: monthEnd(month) });
    if (phone()) setPane("inspector");
  }, [open, setPane]);
  useEffect(() => {
    const onHash = () => {
      if (!window.location.hash.startsWith("#/movimientos")) return;
      const { given, tx: id, adding: what, transfer } = readHash();
      if (given) setFilter({ ...blankFilter(), ...given });
      if (id) { if (!given) arrived.current = id; setTx(id); }
      if (what === "traspaso") setDialog({ kind: "transfer", initial: transfer });
      else if (what) { setAdding(true); setDraft((d) => ({ ...d, income: what === "ingreso" })); setTimeout(() => body.current?.querySelector("[data-nuevo]")?.focus(), 0); }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  // The address says what is on screen, so it can be sent, kept or come back to.
  useEffect(() => { window.history.replaceState(window.history.state, "", address(filter, tx)); }, [filter, tx]);

  useCopilotRefresh(() => { again.current(); });
  useCopilotContext(() => {
    const typed = !!(draft.amount.trim() || draft.counterparty.trim() || draft.note.trim());
    return {
      view: { filters: applied(filter), ...(tx ? { tx } : {}), ...(picked.length ? { selected_ids: picked } : {}), listing: {
        status: current?.loading ? "loading" : current?.error ? "error" : stored.key === queryKey ? "ready" : "pending",
        applied_filters: stored.key === queryKey ? stored.filters : null, loaded_ids: rows.map((entry) => entry.id), total: stored.key === queryKey ? stored.total : null,
      } },
      editors: typed ? [{ kind: "entry-new", object_id: null, dirty: true, fields: draft }] : [],
    };
  });

  const reload = () => Promise.all([again.current(), refresh()]);
  const toPayload = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, k === "category_id" ? (v || null) : v]));
  const add = async () => {
    if (!draft.amount.trim()) return notify({ kind: "error", text: "Falta el importe." });
    if (!draft.account_id) return notify({ kind: "error", text: "Elige una cuenta." });
    const { income, ...fields } = draft;
    const out = await run(() => api.entries.create(toPayload({ ...fields, amount: signedText(draft) })), "Movimiento apuntado.");
    if (out) {
      setDraft((d) => ({ ...d, amount: "", counterparty: "", note: "", category_id: null }));
      setTx(out.id);
      await reload();
      body.current?.querySelector("[data-nuevo]")?.focus();
      if (phone()) setAdding(false);
    }
    return undefined;
  };
  const save = async (id, patch) => {
    const out = await run(() => api.entries.update(id, toPayload(patch)), "Guardado.");
    if (out) await reload();
    return !!out;
  };
  const chosen = useMemo(() => rows.filter((e) => picked.includes(e.id)), [rows, picked]);
  const remove = async (entries) => {
    const at = rows.findIndex((e) => e.id === entries[0].id);
    const nextOne = rows.slice(at + 1).find((e) => !entries.some((x) => x.id === e.id)) || rows[at - 1];
    const twins = new Set();
    const out = await run(() => together(async () => {
      for (const e of entries) {
        if (e.transfer_id && twins.has(e.transfer_id)) continue;      // the other half went with it
        if (e.transfer_id) twins.add(e.transfer_id);
        await api.entries.remove(e.id);
      }
      return true;
    }), entries.length === 1 ? (entries[0].transfer_id ? "Traspaso borrado en las dos cuentas." : "Movimiento borrado.") : `${entries.length} movimientos borrados.`);
    if (!out) return;
    setPicked([]);
    setTx(entries.some((e) => e.id === tx) ? nextOne?.id || "" : tx);
    await reload();
  };
  const categorize = async (category_id) => {
    const targets = chosen.filter((e) => !e.transfer_id);
    const out = await run(() => together(async () => { for (const e of targets) await api.entries.update(e.id, { category_id }); return true; }), `${targets.length} movimientos cambiados de categoría.`);
    if (out) await reload();
  };
  const copy = async (entry) => {
    try { await navigator.clipboard.writeText(uriOf(entry.id)); notify({ kind: "ok", text: "Dirección copiada." }); } catch { notify({ kind: "error", text: "No se pudo copiar." }); }
  };
  const itemsOf = useCallback((e) => (e ? [
    !e.transfer_id && { label: "Crear parecido", icon: "copiar", run: () => setDialog({ kind: "repeat", entry: e }) },
    !e.transfer_id && e.amount_cents < 0 && { label: "Repartir", icon: "gente", run: () => setDialog({ kind: "split", entry: e }) },
    { label: "Unir su recibo", icon: "enlace", run: () => setDialog({ kind: "documents", entry: e }) },
    e.counterparty && !e.transfer_id && { label: `Todo lo de ${e.counterparty}`, icon: "buscar", run: () => setFilter({ ...blankFilter(), from: "", text: e.counterparty }) },
    { label: "Copiar dirección", icon: "copiar", run: () => copy(e) },
    null,
    { label: "Borrar", icon: "papelera", danger: true, keys: "Supr", run: () => remove([e]) },
  ].filter((x) => x !== false && x !== "") : []), [rows, tx, filter]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const byUri = (uri) => rows.find((e) => uriOf(e.id) === uri);
    onScreen.itemsFor = (things) => (things.length === 1 ? itemsOf(byUri(things[0].uri)) : things.length ? [{ label: "Borrar", icon: "papelera", danger: true, run: () => remove(things.map((x) => byUri(x.uri)).filter(Boolean)) }] : []);
    onScreen.pick = (uri) => { const e = byUri(uri); if (e) setTx(e.id); };
    return () => { onScreen.itemsFor = () => []; onScreen.pick = null; };
  }, [rows, itemsOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id) => setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  const choose = (e, event) => {
    if (event?.shiftKey) {
      const a = rows.findIndex((x) => x.id === (anchor.current || tx)), b = rows.indexOf(e);
      setPicked(rows.slice(Math.max(0, Math.min(a, b)), Math.max(a, b) + 1).map((x) => x.id));
      window.getSelection()?.removeAllRanges();
    } else if (event?.ctrlKey || event?.metaKey) {
      if (!picked.length && tx && tx !== e.id) toggle(tx);
      toggle(e.id);
    } else {
      setPicked([]);
      anchor.current = e.id;
      if (event && phone()) setPane("inspector");
    }
    setTx(e.id);
  };
  const onKey = (event) => {
    if (event.target.closest("input, select, textarea, button")) return;
    const at = rows.findIndex((e) => e.id === tx);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1, PageDown: at + 12, PageUp: at - 12 }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      const e = rows[Math.max(0, Math.min(rows.length - 1, to))];
      if (!e) return;
      choose(e, event.shiftKey ? event : null);
      requestAnimationFrame(() => { const node = body.current?.querySelector(`tr[data-key="${CSS.escape(e.id)}"]`); node?.focus(); node?.scrollIntoView({ block: "nearest" }); });
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (phone()) setPane("inspector"); else document.querySelector("[data-first-field]")?.focus();
    } else if (event.key === "Delete") {
      const list = chosen.length ? chosen : rows.filter((e) => e.id === tx);
      if (list.length) { event.preventDefault(); remove(list); }
    } else if (event.key === "Escape" && picked.length) { event.preventDefault(); setPicked([]); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") { event.preventDefault(); setPicked(rows.map((e) => e.id)); }
  };
  const contextMenu = (event, e) => {
    event.preventDefault();
    if (!picked.includes(e.id)) choose(e);
    setMenu({ at: { x: event.clientX, y: event.clientY }, items: picked.length > 1 && picked.includes(e.id) ? [{ label: `Borrar ${picked.length} movimientos`, icon: "papelera", danger: true, run: () => remove(chosen) }] : itemsOf(e) });
  };
  const startAdding = (income = false) => { setDraft((d) => ({ ...d, income })); setAdding(true); requestAnimationFrame(() => body.current?.querySelector("[data-nuevo]")?.focus()); };
  const sortBy = (key) => setFilter((f) => {
    const now = f.sort || "date", order = f.order || "desc";
    if (now !== key) return { ...f, sort: key === "date" ? "" : key, order: key === "date" ? "" : key === "amount" ? "asc" : "asc" };
    return { ...f, order: order === "asc" ? "desc" : "asc" };
  });

  const proposals = useProposals(open ? uriOf(open.id) : "");
  const sums = stored.sums || [];
  const status = <>{current?.error ? <span role="alert">No se pudo cargar: {current.error}</span> : <>
    <span>{stored.total === 1 ? "1 movimiento" : `${stored.total} movimientos`}</span>{sums.map((s) => <span key={s.currency} className="num k-suma">entran {formatCents(s.income, unitOf(s.currency))}, salen {formatCents(s.expense, unitOf(s.currency))}</span>)}</>}</>;
  const total = chosen.reduce((m, e) => m.set(currencyOf(e), (m.get(currencyOf(e)) || 0) + e.amount_cents), new Map());
  const period = filter.from && filter.to && filter.from.slice(0, 7) === filter.to.slice(0, 7) ? monthLabel(filter.from.slice(0, 7)) : "";
  const filtered = !!(filter.account || filter.category || filter.text || filter.tag || filter.to || filter.from !== monthStart());
  const inspector = open ? (
    <EntryDetail key={open.id} entry={open} unit={unit(open)} accounts={accounts} categories={categories} items={() => itemsOf(open)} onSave={save} busy={busy} proposals={proposals}
      onSplit={(entry) => setDialog({ kind: "split", entry })} onDocuments={(entry) => setDialog({ kind: "documents", entry })} onReload={reload} onClose={() => setTx("")} />
  ) : gone ? <div className="h-vacio" role="status"><b>Este movimiento ya no está</b><button type="button" className="h-btn" onClick={() => { setTx(""); setPane(""); }}>Ver la lista</button></div> : null;
  const closeDialog = () => setDialog(null);
  const others = [
    { label: "Apuntar un ingreso", icon: "mas", run: () => startAdding(true) },
    { label: "Traspaso entre cuentas", icon: "cambio", run: () => setDialog({ kind: "transfer" }) },
    { label: "Importar un extracto", icon: "subir", run: () => { window.location.hash = "#/importar"; } },
  ];
  return (
    <Frame title="Movimientos" status={status} inspector={inspector} side={<Side filter={filter} setFilter={setFilter} accounts={accounts} categories={categories} tags={tags} unitOf={unitOf} />} tools={<>
      <h1 className="k-sr">Movimientos</h1>
      <input className="h-campo h-crece" style={{ maxWidth: 280 }} type="search" value={filter.text} onChange={(e) => setFilter((f) => ({ ...f, text: e.target.value }))} placeholder="Concepto, nota o etiqueta" aria-label="Buscar"
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); body.current?.querySelector("tr[data-key]")?.focus(); } }} />
      {filtered && <button type="button" className="h-btn h-btn-0" onClick={() => setFilter(blankFilter())}>{period || "Quitar filtros"}<Icon16 n="x" size={13} /></button>}
      <MenuButton label="Más" items={[{ label: "Buscar un pago por importe", icon: "buscar", run: () => setDialog({ kind: "lookup" }) }, { label: "Actualizar la lista", icon: "girar", run: () => again.current() }]} />
      <span className="h-crece k-no-m" />
      <button type="button" className="h-btn h-btn-1 k-no-m" onClick={() => startAdding()} disabled={!active.length}><Icon16 n="mas" />Apuntar</button>
      <MenuButton className="h-btn h-btn-i k-no-m" label="Apuntar otra cosa" icon="abajo" items={others} />
      <span className="k-solo-m"><MenuButton className="h-btn h-btn-1 h-btn-i" label="Apuntar" icon="mas" items={[{ label: "Apuntar un gasto", icon: "mas", run: () => startAdding() }, ...others]} /></span>
    </>}>
      {!active.length ? <div className="h-vacio"><b>Hace falta una cuenta</b><a href="#/cuentas" className="h-btn h-btn-1">Crear cuenta</a></div> : (
        <table className="h-tabla k-tabla k-mov" aria-label="Movimientos" aria-multiselectable="true" aria-busy={!!result.pending}>
          <thead><tr>{COLUMNS.map(([key, name, cls, width]) => (
            <th key={key} className={cls} style={{ width: width && adding && !phone() ? { date: 142, category: 160, account: 150, amount: 246 }[key] : width && (cls === "k-dk" || !phone()) ? width : key === "date" ? 64 : key === "amount" ? 104 : undefined }}
              aria-sort={(filter.sort || "date") === key ? (filter.order === "asc" ? "ascending" : "descending") : undefined}>
              <button type="button" onClick={() => sortBy(key)}>{name}{(filter.sort || "date") === key && (filter.sort || filter.order) ? (filter.order === "asc" ? " ↑" : " ↓") : ""}</button></th>))}</tr></thead>
          <tbody ref={body} onKeyDown={onKey}>
            {adding && !phone() && <NewEntryRow draft={draft} setDraft={setDraft} accounts={active} categories={categories} onSubmit={add} onClose={() => { setAdding(false); }} busy={busy} />}
            {rows.map((e, i) => {
              const on = picked.length ? picked.includes(e.id) : e.id === tx;
              const label = e.counterparty || e.note;
              return (
                <tr key={e.id} data-key={e.id} aria-selected={on} tabIndex={e.id === tx || (i === 0 && !rows.some((x) => x.id === tx)) ? 0 : -1} data-hoard-thing={uriOf(e.id)} data-hoard-type="tx" data-hoard-title={label || "Movimiento"}
                  onClick={(event) => choose(e, event)} onContextMenu={(event) => contextMenu(event, e)}>
                  <td className="num">{dateShort(e.date)}</td>
                  <td><span className="k-corta"><span data-look="content" translate={label ? "no" : undefined}>{label || "Sin concepto"}</span>
                    {e.docs?.length > 0 && <Icon16 n="documento" size={13} className="k-t3" />}
                    {e.tags?.filter((t) => t !== "traspaso").slice(0, 2).map((t) => <span key={t} className="h-ins k-dk" translate="no">{t}</span>)}</span>
                    <span className="k-t-doble k-solo-m" translate="no">{e.transfer_id ? e.account_name : e.category_name || e.account_name}</span></td>
                  <td className="k-dk">{e.transfer_id ? "Traspaso" : e.category_name ? <span className="k-corta"><i className="k-punto" data-look="data" style={{ background: categories.find((c) => c.id === e.category_id)?.color || "var(--hoard-tinta-off)" }} /><span translate="no">{e.category_name}</span></span> : <span className="k-t3">Sin categoría</span>}</td>
                  <td className="k-dk" translate="no">{e.account_name}</td>
                  <td className={`h-num num ${e.amount_cents > 0 && !e.transfer_id ? "income" : ""}`} style={e.transfer_id ? undefined : { color: e.amount_cents > 0 ? undefined : "var(--hoard-tinta)" }}>{formatCents(e.amount_cents, unit(e))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {active.length > 0 && !rows.length && stored.key === queryKey && !current && <div className="h-vacio"><b>{filtered ? "Nada con estos filtros" : "Todavía no hay movimientos este mes"}</b>
        {filtered ? <button type="button" className="h-btn" onClick={() => setFilter({ ...blankFilter(), from: "" })}>Verlos todos</button> : <button type="button" className="h-btn" onClick={() => startAdding()}>Apuntar el primero</button>}</div>}
      {current?.error && <div className="k-pase"><button type="button" className="h-btn" onClick={() => fetchPage(current.offset, current.append)}>Reintentar</button></div>}
      {!result.pending && stored.nextOffset !== null && <div className="k-pase"><button type="button" className="h-btn" onClick={() => fetchPage(stored.nextOffset, true)} disabled={current?.loading}>{current?.loading ? "Cargando" : "Cargar más"}</button></div>}
      <datalist id="ledger-tags">{tags.map((t) => <option key={t.tag} value={t.tag} />)}</datalist>
      {picked.length > 1 && <div className="h-flot h-suelto k-flot" role="toolbar" aria-label="Lo elegido"><b>{picked.length} elegidos<span className="num k-t2">{[...total].map(([c, cents]) => ` ${formatCents(cents, unitOf(c))}`)}</span></b>
        <CategorySelect value="" onChange={categorize} categories={categories} aria-label="Cambiar la categoría" style={{ width: 170 }} />
        <button type="button" className="h-btn h-btn-0 h-btn-x" onClick={() => remove(chosen)} disabled={busy}>Borrar</button>
        <button type="button" className="h-btn h-btn-0 h-btn-i" aria-label="Quitar la selección" onClick={() => setPicked([])}><Icon16 n="x" /></button></div>}
      {menu && <Menu at={menu.at} items={menu.items} label="Acciones" onClose={() => setMenu(null)} />}
      <Modal open={adding && phone()} title={draft.income ? "Ingreso" : "Gasto"} onClose={() => setAdding(false)}><EntryForm draft={draft} setDraft={setDraft} accounts={active} categories={categories} onSubmit={add} onCancel={() => setAdding(false)} busy={busy} /></Modal>
      <Modal open={dialog?.kind === "transfer"} title="Traspaso entre cuentas" onClose={closeDialog}><TransferForm accounts={active} initial={dialog?.initial} run={run} busy={busy} onClose={closeDialog} onDone={() => { closeDialog(); reload(); }} /></Modal>
      <Modal open={dialog?.kind === "lookup"} wide title="Buscar un pago por importe" onClose={closeDialog}><PaymentLookup accounts={accounts} onLinked={reload} onClose={closeDialog} /></Modal>
      <SplitDialog entry={dialog?.kind === "split" ? dialog.entry : null} symbol={unit(dialog?.entry)} run={run} busy={busy} onClose={closeDialog} onDone={(out) => { if (out) closeDialog(); reload(); }} />
      {dialog?.kind === "repeat" && <EntryRepeatDialog key={dialog.entry.id} entry={dialog.entry} accounts={accounts} categories={categories} onClose={closeDialog} onCreated={(created) => { notify({ kind: "ok", text: "Movimiento apuntado." }); setTx(created.id); reload(); }} />}
      {dialog?.kind === "documents" && <EntryDocumentsDialog key={dialog.entry.id} entry={open?.id === dialog.entry.id ? open : dialog.entry} currency={unit(dialog.entry)} onClose={closeDialog} onSaved={() => reload()} />}
    </Frame>
  );
}
