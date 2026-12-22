import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { Datum, Page, Section, ConfirmDialog, useAction } from "../components/ui.jsx";
import { changedFields } from "../copilot-context.js";
import { useCopilotContext } from "../copilot-hooks.js";

function MailSettings({ notify }) {
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [resetting, setResetting] = useState(false);
  const [withEntries, setWithEntries] = useState(false);
  const [run, busy] = useAction(notify);
  useEffect(() => {
    api.mail.settings().then((s) => { const f = { faustus_dir: s.faustus_dir || "", faustus_owner: s.faustus_owner || "" }; setForm(f); setSaved(f); }).catch(() => setForm(null));
  }, []);
  useCopilotContext(() => ({ editors: form && saved ? [{ kind: "mail-settings-form", object_id: null, dirty: Object.keys(changedFields(saved, form)).length > 0, fields: form }] : [] }));
  if (!form) return null;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = async () => {
    const changed = changedFields(saved, form);   // only what the user changed, so a concurrent change of the other field survives
    if (!Object.keys(changed).length) return;
    if (await run(() => api.mail.saveSettings(changed), "Ajustes guardados.")) setSaved(form);
  };
  return (
    <Section title="Correo">
      <Datum label="Carpeta de Faustus"><input className="h-campo" value={form.faustus_dir} onChange={set("faustus_dir")} onBlur={save} placeholder="La encuentra sola" disabled={busy} /></Datum>
      <Datum label="Usuario de Faustus"><input className="h-campo" value={form.faustus_owner} onChange={set("faustus_owner")} onBlur={save} placeholder="Solo si hay varios" disabled={busy} /></Datum>
      <Datum as="div" label="Cobros y lecturas"><a href="#/correo?leer=1" className="k-link">Cómo se lee el correo</a></Datum>
      <Datum as="div" label="Lo leído"><button type="button" className="h-btn h-btn-x" onClick={() => setResetting(true)} disabled={busy}>Empezar de cero</button></Datum>
      <ConfirmDialog open={resetting} title="Empezar de cero con el correo" confirmLabel="Borrar" onCancel={() => setResetting(false)}
        text={<>Se borran los correos leídos, las suscripciones que salieron de ellos y los avisos.
          <span className="k-opcion"><input type="checkbox" className="h-cas" id="reset-entries" checked={withEntries} onChange={(e) => setWithEntries(e.target.checked)} /><label htmlFor="reset-entries">También sus movimientos, menos los que ya trajo el banco</label></span></>}
        onConfirm={async () => {
          setResetting(false);
          const out = await run(() => api.mail.reset({ delete_entries: withEntries }));
          if (out) notify({ kind: "ok", text: `Borrados ${out.mail_messages} correos, ${out.subscriptions} suscripciones y ${out.entries_deleted || 0} movimientos.` });
          setWithEntries(false);
        }} />
    </Section>
  );
}

function AlertSettings({ notify }) {
  const [form, setForm] = useState(null);
  const [run, busy] = useAction(notify);
  useEffect(() => { api.alerts.settings().then(setForm).catch(() => setForm(null)); }, []);
  if (!form) return null;
  const save = async (patch) => { const out = await run(() => api.alerts.save(patch), "Ajustes guardados."); if (out) setForm(out); };
  const number = (key, max, unit) => (
    <span className="k-fila-c"><input type="number" min={0} max={max} className="h-campo num" style={{ width: 72 }} defaultValue={form[key]} disabled={busy}
      onBlur={(e) => { const v = Math.max(0, Math.min(max, Math.round(Number(e.target.value) || 0))); if (v !== form[key]) save({ [key]: v }); }} /><span className="k-t2">{unit}</span></span>
  );
  return (
    <Section title="Avisos">
      <Datum label="Renovación mensual o semanal">{number("renew_days", 30, "días antes, 0 para no avisar")}</Datum>
      <Datum label="Renovación anual">{number("renew_days_yearly", 60, "días antes, 0 para no avisar")}</Datum>
      <Datum label="Presupuestos"><input type="checkbox" role="switch" className="h-int" checked={form.budget} disabled={busy} onChange={(e) => save({ budget: e.target.checked })} /></Datum>
      {form.budget && <Datum label="Primer aviso">{number("budget_warn_pct", 99, "% del presupuesto, 0 para avisar solo al pasarlo")}</Datum>}
    </Section>
  );
}

export default function Ajustes() {
  const { settings, dataDir, version, refresh, notify, theme, setTheme, language, setLanguage } = useApp();
  const [symbol, setSymbol] = useState(settings?.currency_symbol || "€");
  const [run, busy] = useAction(notify);
  useCopilotContext(() => ({ editors: [{ kind: "currency-form", object_id: null, dirty: settings?.currency_symbol != null && symbol.trim() !== settings.currency_symbol, fields: { currency_symbol: symbol } }] }));
  const save = async () => {
    const next = symbol.trim() || "€";
    if (next !== settings?.currency_symbol && await run(() => api.settings({ currency_symbol: next }), "Ajustes guardados.")) refresh();
  };
  return (
    <Page title="Ajustes">
      <div className="k-ancho">
        <Section title="Pantalla">
          <Datum as="div" label="Aspecto"><span className="h-seg" role="group" aria-label="Aspecto"><button type="button" aria-pressed={theme !== "light"} onClick={() => setTheme("dark")}>Oscuro</button><button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")}>Claro</button></span></Datum>
          <Datum as="div" label="Idioma"><span className="h-seg" role="group" aria-label="Idioma" translate="no"><button type="button" aria-pressed={language === "es"} onClick={() => setLanguage("es")}>Español</button><button type="button" aria-pressed={language === "en"} onClick={() => setLanguage("en")}>English</button></span></Datum>
          <Datum label="Símbolo del euro"><input className="h-campo" style={{ width: 72 }} value={symbol} maxLength={5} onChange={(e) => setSymbol(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && save()} disabled={busy} /></Datum>
        </Section>
        <AlertSettings notify={notify} />
        <MailSettings notify={notify} />
        <Section title="Instalación">
          <Datum as="div" label="Versión"><span>{version}</span></Datum>
          <Datum as="div" label="Datos" tall><span className="k-mono">{dataDir}</span></Datum>
          <Datum as="div" label="Cambiar la carpeta" tall><span className="k-mono">LEDGER_DATA_DIR</span></Datum>
          <Datum as="div" label="Servidor MCP" tall><span className="k-mono">npm run mcp</span></Datum>
        </Section>
      </div>
    </Page>
  );
}
