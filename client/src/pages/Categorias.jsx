import FamilyArrival, { addressTarget, useAddressParam } from "../components/FamilyArrival.jsx";
import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import Proposals from "../components/Proposals.jsx";
import { useApp } from "../App.jsx";
import { Page, Section, Field, useAction, ConfirmDialog } from "../components/ui.jsx";
import { formatCents, centsToText, parseAmount, KINDS, thisMonth } from "../format.js";
import { useCopilotContext } from "../copilot-hooks.js";

/** Budget cell: click to edit, blur/Enter saves immediately, Escape cancels. */
function BudgetCell({ category, carried = 0, onSave, symbol }) {
  const [text, setText] = useState(null);
  useCopilotContext(() => ({ editors: text === null ? [] : [{ kind: "category-budget", object_id: category.id, dirty: text !== (category.monthly_budget == null ? "" : centsToText(category.monthly_budget)), fields: { monthly_budget: text } }] }));
  if (category.kind !== "expense") return <span className="help">—</span>;
  if (text === null) {
    return (<>
      <button type="button" className="btn-link num" onClick={() => setText(category.monthly_budget == null ? "" : centsToText(category.monthly_budget))} aria-label={`Editar presupuesto de ${category.name}`}>
        {category.monthly_budget == null ? "Sin presupuesto" : formatCents(category.monthly_budget, symbol)}
      </button>
      {category.monthly_budget != null && <div className="mt-1 text-[12px]">
        {carried > 0 && <span className="help mr-2" title="Lo que sobró de meses anteriores">+{formatCents(carried, symbol)}</span>}
        <label className="help inline-flex items-center gap-1"><input type="checkbox" checked={!!category.rollover} onChange={(e) => onSave(category.id, { rollover: e.target.checked })} />Pasar lo que sobre</label>
      </div>}
      </>
    );
  }
  const commit = async () => {
    const value = text.trim() === "" ? null : Math.abs(parseAmount(text) ?? NaN);
    if (Number.isNaN(value)) return;
    setText(null);
    if (value !== category.monthly_budget) await onSave(category.id, { monthly_budget: value });
  };
  return (
    <input
      className="field field-sm num w-[110px]"
      inputMode="decimal"
      value={text}
      autoFocus
      placeholder="250"
      aria-label={`Presupuesto mensual de ${category.name}`}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setText(null); }}
    />
  );
}

function NewCategoryForm({ categories, onCreate, onDraft, busy }) {
  const [form, setForm] = useState({ name: "", kind: "expense", parent_id: "", monthly_budget: "", color: "#8a5a19" });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  useEffect(() => { onDraft(form.name.trim() || form.monthly_budget.trim() ? form : null); }, [form]);   // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async (e) => {
    e.preventDefault();
    const budget = form.monthly_budget.trim() ? Math.abs(parseAmount(form.monthly_budget) ?? NaN) : null;
    if (Number.isNaN(budget)) return;
    const ok = await onCreate({ name: form.name, kind: form.kind, parent_id: form.parent_id || null, monthly_budget: form.kind === "expense" ? budget : null, color: form.color });
    if (ok) setForm((f) => ({ ...f, name: "", monthly_budget: "", parent_id: "" }));
  };
  return (
    <form onSubmit={submit} className="panel grid gap-3 sm:grid-cols-[2fr_1fr_1fr_1fr_60px_auto] sm:items-end">
      <Field label="Nombre"><input className="field" value={form.name} onChange={set("name")} required maxLength={80} placeholder="Nueva categoría" /></Field>
      <Field label="Tipo"><select className="field" value={form.kind} onChange={set("kind")}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Dentro de">
        <select className="field" value={form.parent_id} onChange={set("parent_id")}>
          <option value="">(ninguna)</option>
          {categories.filter((c) => c.kind === form.kind && !c.parent_id && !c.archived).map((c) => <option key={c.id} value={c.id} translate="no">{c.name}</option>)}
        </select>
      </Field>
      <Field label="Presupuesto/mes"><input className="field num" inputMode="decimal" value={form.monthly_budget} onChange={set("monthly_budget")} disabled={form.kind !== "expense"} placeholder="250" /></Field>
      <Field label="Color"><input type="color" className="field h-[38px] p-1" value={form.color} onChange={set("color")} /></Field>
      <button type="submit" className="btn btn-primary" disabled={busy}>Crear</button>
    </form>
  );
}

const FIELD_LABEL = { counterparty: "Contraparte", note: "Concepto", any: "Cualquiera" };
const SIGN_LABEL = { expense: "Gastos", income: "Ingresos", any: "Ambos" };
const SOURCE_LABEL = { user: "tuya", model: "propuesta por la IA", history: "del historial" };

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
      <p className="help mb-3">Una regla pone categoría a los movimientos cuya contraparte (o concepto) contiene un texto. Se aplican solas a lo que entra por importación o por correo; la IA puede proponerlas, pero solo se guardan las que aceptas.</p>
      <form onSubmit={submit} className="panel mb-3 grid gap-3 sm:grid-cols-[2fr_1.5fr_1fr_1fr_auto] sm:items-end">
        <Field label="Si contiene"><input className="field" value={form.pattern} onChange={set("pattern")} required minLength={2} maxLength={80} placeholder="mercadona" /></Field>
        <Field label="Categoría">
          <select className="field" value={form.category_id} onChange={set("category_id")} required>
            <option value="">Elige…</option>
            {active.map((c) => <option key={c.id} value={c.id} translate="no">{c.name}</option>)}
          </select>
        </Field>
        <Field label="Mirar en"><select className="field" value={form.field} onChange={set("field")}>{Object.entries(FIELD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Solo"><select className="field" value={form.sign} onChange={set("sign")}>{Object.entries(SIGN_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <button type="submit" className="btn btn-primary" disabled={busy}>Añadir regla</button>
      </form>
      <div className="mb-3 flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={busy} onClick={() => suggest(true)}>Proponer reglas con IA</button>
        <button type="button" className="btn" disabled={busy} onClick={() => suggest(false)}>Proponer desde el historial</button>
        <button type="button" className="btn" disabled={busy || !rules.length} onClick={dryRun}>Ver qué categorizarían</button>
      </div>
      {preview && (
        <div className="panel mb-3">
          <p>{preview.matched} de {preview.uncategorized} movimientos sin categoría encajan con alguna regla.</p>
          {preview.examples.slice(0, 8).map((x) => <div key={x.entry_id} className="help">{x.date} · {x.counterparty || "—"} → {x.category} <span className="chip">{x.rule}</span></div>)}
          {preview.matched > 0 && <button type="button" className="btn btn-primary mt-2" disabled={busy} onClick={apply}>Aplicar a {preview.matched} movimientos</button>}
        </div>
      )}
      {suggestions && (
        <div className="panel mb-3">
          <p className="help">{suggestions.suggestions.length ? `${suggestions.suggestions.length} propuestas` : "Sin propuestas"}{suggestions.model?.used ? (suggestions.model.ok ? ` · modelo ${suggestions.model.model || ""}` : ` · el modelo no respondió (${suggestions.model.error})`) : ""}</p>
          {suggestions.suggestions.map((s) => (
            <div key={`${s.pattern}-${s.category_id}`} className="flex flex-wrap items-center gap-2 py-1">
              <span className="chip">{s.pattern}</span> → <strong>{s.category}</strong>
              <span className="help">{s.covers} mov. · {SOURCE_LABEL[s.source]}{s.why ? ` · ${s.why}` : ""}</span>
              <button type="button" className="btn btn-sm ml-auto" disabled={busy} onClick={() => accept(s)}>Aceptar</button>
            </div>
          ))}
        </div>
      )}
      <div className="overflow-x-auto"><table className="table">
        <thead><tr><th>Si contiene</th><th>Categoría</th><th>Mirar en</th><th>Solo</th><th className="num">Usos</th><th></th></tr></thead>
        <tbody>
          {rules.length === 0 && <tr><td colSpan={6} className="help">Sin reglas todavía.</td></tr>}
          {rules.map((r) => (
            <tr key={r.id} style={r.enabled ? undefined : { opacity: 0.55 }}>
              <td><span className="chip">{r.pattern}</span> <span className="help">{SOURCE_LABEL[r.source]}</span></td>
              <td>{r.category?.name || "—"}</td>
              <td>{FIELD_LABEL[r.field]}</td>
              <td>{SIGN_LABEL[r.sign]}</td>
              <td className="num">{r.hits}</td>
              <td className="whitespace-nowrap text-right">
                <button type="button" className="btn btn-sm" onClick={() => toggle(r)}>{r.enabled ? "Pausar" : "Activar"}</button>
                <button type="button" className="btn btn-danger btn-sm ml-1" onClick={() => remove(r)}>Borrar</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </Section>
  );
}

export default function Categorias() {
  const { categories, settings, refresh, notify } = useApp();
  const symbol = settings?.currency_symbol || "€";
  const [run, busy] = useAction(notify);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [name, setName] = useState("");
  const [carried, setCarried] = useState(new Map());   // cents left over from earlier months, by category
  useEffect(() => {
    let live = true;
    api.summary(thisMonth()).then((s) => live && setCarried(new Map(s.categories.map((c) => [c.id, c.carried || 0]))), () => {});
    return () => { live = false; };
  }, [categories]);
  const [creating, setCreating] = useState(null);   // the new-category form reports its draft here
  useCopilotContext(() => {
    const renamed = categories.find((c) => c.id === renaming);
    return { editors: [
      ...(renamed ? [{ kind: "category-name", object_id: renamed.id, dirty: name.trim() !== renamed.name, fields: { name } }] : []),
      ...(creating ? [{ kind: "category-new", object_id: null, dirty: true, fields: creating }] : []),
    ] };
  });

  const update = async (id, patch, okText = "Categoría actualizada.") => {
    const out = await run(() => api.categories.update(id, patch), okText);
    if (out) refresh();
    return !!out;
  };
  const create = async (data) => {
    const out = await run(() => api.categories.create(data), "Categoría creada.");
    if (out) refresh();
    return !!out;
  };
  const remove = async () => {
    const c = pendingDelete;
    setPendingDelete(null);
    const out = await run(() => api.categories.remove(c.id), "Categoría borrada.");
    if (out) refresh();
  };

  // Tree-ish order: parents followed by their children, per kind.
  const ordered = (kind) => {
    const list = categories.filter((c) => c.kind === kind);
    const roots = list.filter((c) => !c.parent_id || !list.some((p) => p.id === c.parent_id));
    return roots.flatMap((r) => [{ ...r, depth: 0 }, ...list.filter((c) => c.parent_id === r.id).map((c) => ({ ...c, depth: 1 }))]);
  };

  const addressed = useAddressParam("category");
  const target = categories.find((item) => item.id === addressed);
  const row = (c) => (
    <tr data-hoard-thing={`hoard://ledger/category/${c.id}`} data-hoard-type="data" data-hoard-title={c.name} key={c.id} {...addressTarget(c.id)} style={c.archived ? { opacity: 0.55 } : undefined}>
      <td>
        <span className="inline-flex items-center gap-2" style={{ paddingLeft: c.depth ? 18 : 0 }}>
          <input type="color" value={c.color || "#7a7a7a"} aria-label={`Color de ${c.name}`} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" onChange={(e) => update(c.id, { color: e.target.value }, null)} />
          {renaming === c.id ? (
            <input className="field field-sm" value={name} autoFocus aria-label="Nuevo nombre" onChange={(e) => setName(e.target.value)}
              onBlur={() => { setRenaming(null); if (name.trim() && name !== c.name) update(c.id, { name: name.trim() }); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") { setName(c.name); setRenaming(null); } }} />
          ) : (
            <button type="button" className="btn-link" style={{ color: "var(--ink)" }} onClick={() => { setName(c.name); setRenaming(c.id); }} title="Renombrar">{c.name}</button>
          )}
          {c.archived && <span className="chip">Archivada</span>}
        </span>
      </td>
      <td className="num"><BudgetCell category={c} carried={carried.get(c.id)} onSave={(id, patch) => update(id, patch, "Presupuesto guardado.")} symbol={symbol} /></td>
      <td className="whitespace-nowrap text-right">
        <button type="button" className="btn btn-sm" onClick={() => update(c.id, { archived: !c.archived }, c.archived ? "Categoría recuperada." : "Categoría archivada.")}>{c.archived ? "Recuperar" : "Archivar"}</button>
        {c.archived && <button type="button" className="btn btn-danger btn-sm ml-1" onClick={() => setPendingDelete(c)}>Borrar</button>}
      </td>
    </tr>
  );

  const table = (kind) => (
    <div className="overflow-x-auto"><table className="table">
      <thead><tr><th>Nombre</th><th>{kind === "expense" ? "Presupuesto mensual" : ""}</th><th></th></tr></thead>
      <tbody>{ordered(kind).map(row)}</tbody>
    </table></div>
  );

  return (
    <Page title="Categorías" description="Pulsa un nombre para renombrarlo y un presupuesto para cambiarlo; se guarda al salir del campo. Solo las categorías de gasto tienen presupuesto.">
      <FamilyArrival id={addressed} title={target?.name} ready list="#/categorias"
        uri={"hoard://ledger/category/" + encodeURIComponent(addressed)} />
      <Proposals kind="category" />
      <div className="mb-4"><NewCategoryForm categories={categories} onCreate={create} onDraft={setCreating} busy={busy} /></div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section title="Gastos">{table("expense")}</Section>
        <Section title="Ingresos">{table("income")}</Section>
      </div>
      <div className="mt-4"><CategoryRules categories={categories} notify={notify} refresh={refresh} /></div>
      <ConfirmDialog open={!!pendingDelete} title="Borrar categoría" text={`Se borrará "${pendingDelete?.name}". Solo es posible si no tiene movimientos.`} onConfirm={remove} onCancel={() => setPendingDelete(null)} />
    </Page>
  );
}
