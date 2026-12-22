import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { Icon16 } from "../components/kit.jsx";
import { useProposals } from "../components/ProposalMarks.jsx";
import { Missing, RecordForm, Records, copyAddress, useSelected } from "../components/Records.jsx";
import { Page, Section, Field, Modal, useAction } from "../components/ui.jsx";
import { formatCents, centsToText, dateShort, monthEnd, parseAmount, thisMonth, KINDS } from "../format.js";
import { useCopilotContext } from "../copilot-hooks.js";

/** The budget of a row, written in place: Enter or leaving the field saves it, Escape gives it up. */
function BudgetCell({ category, carried = 0, onSave, symbol }) {
  const [text, setText] = useState(null);
  const saved = category.monthly_budget == null ? "" : centsToText(category.monthly_budget);
  useCopilotContext(() => ({ editors: text === null ? [] : [{ kind: "category-budget", object_id: category.id, dirty: text !== saved, fields: { monthly_budget: text } }] }));
  if (category.kind !== "expense") return null;
  if (text === null) return <button type="button" className={`k-celda num ${saved ? "" : "k-t3"}`} onClick={() => setText(saved)} aria-label={`Presupuesto de ${category.name}`}>{carried > 0 && saved && <span className="k-t3" style={{ marginRight: 6 }} title="Lo que sobró de meses anteriores">{`+${formatCents(carried, symbol)}`}</span>}{saved ? formatCents(category.monthly_budget, symbol) : "Poner"}</button>;
  const commit = async () => {
    const value = text.trim() === "" ? null : Math.abs(parseAmount(text) ?? NaN);
    if (Number.isNaN(value)) return;
    setText(null);
    if (value !== category.monthly_budget) await onSave(category, { monthly_budget: value }, "Presupuesto guardado.");
  };
  return <input className="h-campo num" style={{ height: 26 }} inputMode="decimal" value={text} autoFocus aria-label={`Presupuesto de ${category.name}`} onFocus={(e) => e.target.select()}
    onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setText(null); }} />;
}

const FIELD_LABEL = { counterparty: "Concepto", note: "Nota", any: "Los dos" };
const SIGN_LABEL = { expense: "Gastos", income: "Ingresos", any: "Ambos" };
const SOURCE_LABEL = { user: "", model: "del modelo", history: "del historial" };

/** Category rules: the model (or the history) proposes them, the user keeps them, a plain matcher applies them. */
function CategoryRules({ categories, notify, refresh }) {
  const [run, busy] = useAction(notify);
  const [rules, setRules] = useState([]);
  const [suggestions, setSuggestions] = useState(null);
  const [preview, setPreview] = useState(null);
  const [form, setForm] = useState({ pattern: "", category_id: "", field: "counterparty", sign: "expense" });
  const load = async () => { const out = await api.categoryRules.list().catch(() => null); if (out) setRules(out.rules); };
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = async (data, ok = "Regla guardada.") => { const out = await run(() => api.categoryRules.create(data), ok); if (out) { await load(); setPreview(null); } return out; };
  const submit = async (e) => {
    e.preventDefault();
    if (await save({ ...form, source: "user" })) setForm((f) => ({ ...f, pattern: "" }));
  };
  const toggle = async (r) => { if (await run(() => api.categoryRules.update(r.id, { enabled: !r.enabled }), null)) load(); };
  const remove = async (r) => { if (await run(() => api.categoryRules.remove(r.id), "Regla borrada.")) load(); };
  const suggest = async (useModel) => {
    const out = await run(() => api.categoryRules.suggest({ use_model: useModel }), null);
    if (out) setSuggestions(out);
  };
  const dryRun = async () => { const out = await run(() => api.categoryRules.apply({ dry_run: true }), null); if (out) setPreview(out); };
  const apply = async () => {
    const out = await run(() => api.categoryRules.apply({}), null);
    if (out) { notify({ kind: "ok", text: `${out.applied} movimientos categorizados.` }); setPreview(null); load(); refresh(); }
  };
  const accept = async (s) => {
    if (await save({ pattern: s.pattern, category_id: s.category_id, field: s.field, sign: s.sign, source: s.source, note: s.why || "" }, "Regla añadida.")) {
      setSuggestions((cur) => cur && { ...cur, suggestions: cur.suggestions.filter((x) => x !== s) });
    }
  };
  const active = categories.filter((c) => !c.archived);
  return (
    <Section title="Reglas automáticas">
      <form onSubmit={submit} className="k-forma mb-3">
        <Field label="Si contiene"><input className="h-campo" value={form.pattern} onChange={set("pattern")} required minLength={2} maxLength={80} placeholder="supermercado" /></Field>
        <Field label="Categoría">
          <select className="h-sel" value={form.category_id} onChange={set("category_id")} required>
            <option value="">Elige…</option>
            {active.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Mirar en"><select className="h-sel" value={form.field} onChange={set("field")}>{Object.entries(FIELD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Solo"><select className="h-sel" value={form.sign} onChange={set("sign")}>{Object.entries(SIGN_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <button type="submit" className="h-btn" disabled={busy}>Añadir regla</button>
      </form>
      <div className="mb-3 flex flex-wrap gap-2">
        <button type="button" className="h-btn" disabled={busy} onClick={() => suggest(true)}>Proponer con el modelo</button>
        <button type="button" className="h-btn" disabled={busy} onClick={() => suggest(false)}>Proponer por el historial</button>
        <button type="button" className="h-btn" disabled={busy || !rules.length} onClick={dryRun}>Ver a qué afectan</button>
      </div>
      {preview && (
        <div className="k-bloque mb-3">
          <p>{preview.matched} de {preview.uncategorized} movimientos sin categoría encajan con alguna regla.</p>
          {preview.examples.slice(0, 8).map((x) => <div key={x.entry_id} className="h-sub">{dateShort(x.date)}, <span translate="no">{x.counterparty || "Sin concepto"}</span>, a <span translate="no">{x.category}</span> <span className="h-ins">{x.rule}</span></div>)}
          {preview.matched > 0 && <button type="button" className="h-btn h-btn-1 mt-2" disabled={busy} onClick={apply}>Aplicar a {preview.matched} movimientos</button>}
        </div>
      )}
      {suggestions && (
        <div className="k-bloque mb-3">
          <p className="h-sub">{suggestions.suggestions.length ? `${suggestions.suggestions.length} propuestas` : "Sin propuestas"}{suggestions.model?.used ? (suggestions.model.ok ? `, con ${suggestions.model.model || "el modelo"}` : `. El modelo no respondió: ${suggestions.model.error}`) : ""}</p>
          {suggestions.suggestions.map((s) => (
            <div key={`${s.pattern}-${s.category_id}`} className="flex flex-wrap items-center gap-2 py-1">
              <span className="h-ins" translate="no">{s.pattern}</span> <strong translate="no">{s.category}</strong>
              <span className="h-sub">{s.covers} movimientos{s.why ? `, ${s.why}` : ""}</span>
              <button type="button" className="h-btn h-btn-s ml-auto" disabled={busy} onClick={() => accept(s)}>Aceptar</button>
            </div>
          ))}
        </div>
      )}
      {rules.length > 0 && <div className="k-rueda-x"><table className="h-tabla">
        <thead><tr><th>Si contiene</th><th>Categoría</th><th>Mirar en</th><th>Solo</th><th className="num">Usos</th><th></th></tr></thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id} style={r.enabled ? undefined : { opacity: 0.55 }}>
              <td><span className="h-ins">{r.pattern}</span> <span className="h-sub">{SOURCE_LABEL[r.source]}</span></td>
              <td>{r.category?.name || "—"}</td>
              <td>{FIELD_LABEL[r.field]}</td>
              <td>{SIGN_LABEL[r.sign]}</td>
              <td className="num">{r.hits}</td>
              <td className="whitespace-nowrap text-right">
                <button type="button" className="h-btn" onClick={() => toggle(r)}>{r.enabled ? "Pausar" : "Activar"}</button>
                <button type="button" className="h-btn h-btn-x ml-1" onClick={() => remove(r)}>Borrar</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>}
    </Section>
  );
}

export default function Categorias() {
  const { categories, settings, refresh, notify } = useApp();
  const symbol = settings?.currency_symbol || "€";
  const [run, busy] = useAction(notify);
  const [creating, setCreating] = useState(false);
  const [id, choose] = useSelected("category");
  const [spent, setSpent] = useState(new Map());
  useEffect(() => { let alive = true; api.summary(thisMonth()).then((s) => alive && setSpent(new Map(s.categories.map((l) => [l.id, l])))).catch(() => {}); return () => { alive = false; }; }, [categories]);
  const chosen = categories.find((c) => c.id === id);
  const proposals = useProposals(chosen ? `hoard://ledger/category/${chosen.id}` : "");

  const fields = (own) => [
    { key: "name", label: "Nombre", required: true, maxLength: 80, first: true },
    !own && { key: "kind", label: "Tipo", type: "select", options: Object.entries(KINDS), also: () => ({ parent_id: "" }) },
    { key: "parent_id", label: "Dentro de", type: "select", options: (f) => [["", "Ninguna"], ...categories.filter((c) => c.kind === f.kind && !c.parent_id && !c.archived && c.id !== own).map((c) => [c.id, c.name, true])] },
    { key: "monthly_budget", label: "Presupuesto", type: "amount", place: "budget", when: (f) => f.kind === "expense" },
    { key: "rollover", label: "Pasar lo que sobre", type: "check", when: (f) => f.kind === "expense" && !!String(f.monthly_budget ?? "").trim() },
    { key: "color", label: "Color", type: "color" },
  ];
  const formOf = (c) => ({ name: c.name, kind: c.kind, parent_id: c.parent_id || "", monthly_budget: c.monthly_budget == null ? "" : centsToText(c.monthly_budget), rollover: !!c.rollover, color: c.color || "#8a8a86" });
  const payload = (values) => {
    const out = { ...values };
    if ("parent_id" in out) out.parent_id = out.parent_id || null;
    if ("monthly_budget" in out && typeof out.monthly_budget !== "number") out.monthly_budget = out.monthly_budget?.trim() ? Math.abs(parseAmount(out.monthly_budget) ?? NaN) : null;
    return out;
  };
  const send = async (values, text, call) => {
    const data = payload(values);
    if (Number.isNaN(data.monthly_budget)) { notify({ kind: "error", text: "El presupuesto no es un importe." }); return null; }
    const out = await run(() => call(data), text);
    if (out) await refresh();
    return out;
  };
  const create = async (values) => { const out = await send({ ...values, monthly_budget: values.kind === "expense" ? values.monthly_budget : "" }, "Categoría creada.", api.categories.create); if (out) { setCreating(false); choose(out.id); } return !!out; };
  const update = (c, values, text = "Categoría guardada.") => send(values, text, (data) => api.categories.update(c.id, data));
  const remove = async (c) => { if (await run(() => api.categories.remove(c.id), "Categoría borrada.")) { choose(""); refresh(); } };
  const movements = (c) => `#/movimientos?${new URLSearchParams({ from: `${thisMonth()}-01`, to: monthEnd(thisMonth()), category: c.id })}`;
  const menu = (c) => c && [
    { label: "Ver los de este mes", icon: "lista", run: () => { window.location.hash = movements(c); } },
    { label: "Copiar dirección", icon: "copiar", run: () => copyAddress(`hoard://ledger/category/${c.id}`, notify) },
    null,
    { label: c.archived ? "Recuperar" : "Archivar", icon: "archivo", run: () => update(c, { archived: !c.archived }, c.archived ? "Categoría recuperada." : "Categoría archivada.") },
    c.archived && { label: "Borrar", icon: "papelera", danger: true, run: () => remove(c) },
  ].filter((x) => x !== false);

  const rows = ["expense", "income"].flatMap((kind) => {
    const all = categories.filter((c) => c.kind === kind), roots = all.filter((c) => !c.parent_id || !all.some((p) => p.id === c.parent_id));
    return roots.flatMap((c) => [c, ...all.filter((x) => x.parent_id === c.id).map((x) => ({ ...x, child: true }))]).sort((a, b) => a.archived - b.archived);
  });
  const amount = (c) => { const l = spent.get(c.id); return l ? (c.kind === "expense" ? l.spent : l.earned) : 0; };
  return (
    <Page title="Categorías" wide actions={<button type="button" className="h-btn h-btn-1" aria-label="Nueva categoría" onClick={() => setCreating(true)}><Icon16 n="mas" /><span className="k-no-m">Nueva categoría</span></button>}
      inspector={chosen ? (
        <RecordForm key={chosen.id} id={chosen.id} initial={formOf(chosen)} fields={fields(chosen.id)} editor={{ kind: "category-name" }} busy={busy} title={chosen.name} items={() => menu(chosen)} onClose={() => choose("")} proposals={proposals}
          onSave={(values) => update(chosen, values)} foot={<><span className="h-crece" /><a className="h-btn" href={movements(chosen)}>Ver los de este mes</a></>} />
      ) : id && <Missing onClose={() => choose("")} />}>
      <Records label="Categorías" rows={rows} id={id} onChoose={choose} kind="category" type="data" titleOf={(c) => c.name} menu={menu} groupOf={(c) => (c.archived ? "Archivadas" : c.kind === "expense" ? "Gastos" : "Ingresos")} dim={(c) => c.archived}
        columns={[
          { key: "name", name: "Categoría", own: true, cell: (c) => <span className="k-corta k-con-punto" style={c.child ? { paddingLeft: 18 } : undefined}><i className="k-punto" data-look="data" style={{ background: c.color || "var(--hoard-tinta-off)" }} /><span translate="no">{c.name}</span></span> },
          { key: "month", name: "Este mes", cls: "h-num num", width: 140, narrow: 96, cell: (c) => (amount(c) ? <span className={spent.get(c.id)?.over ? "k-malo" : ""}>{formatCents(amount(c), symbol)}</span> : "") },
          { key: "budget", name: "Presupuesto", cls: "h-num", width: 170, narrow: 110, cell: (c) => <BudgetCell category={c} carried={spent.get(c.id)?.carried} onSave={update} symbol={symbol} /> },
          { key: "bar", name: "", cls: "k-dk", width: 180, cell: (c) => { const l = spent.get(c.id); return l?.budget ? <span className={`k-gasto ${l.over ? "k-pasa" : ""}`} style={{ display: "block" }}><span style={{ width: `${Math.min(100, (l.spent / l.budget) * 100)}%` }} /></span> : null; } },
        ]} />
      <div className="k-hoja-n"><CategoryRules categories={categories} notify={notify} refresh={refresh} /></div>
      <Modal open={creating} title="Nueva categoría" onClose={() => setCreating(false)}>
        <RecordForm initial={{ name: "", kind: "expense", parent_id: "", monthly_budget: "", rollover: false, color: "#8a5a19" }} fields={fields()} editor={{ kind: "category-new" }} busy={busy} submit="Crear" onCancel={() => setCreating(false)} onSave={create} />
      </Modal>
    </Page>
  );
}
