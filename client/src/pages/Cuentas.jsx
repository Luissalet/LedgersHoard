import React, { useState } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import AccountBalanceSnapshot from "../components/AccountBalanceSnapshot.jsx";
import { Icon16 } from "../components/kit.jsx";
import { Missing, RecordForm, Records, copyAddress, useSelected } from "../components/Records.jsx";
import StatementClosings from "../components/StatementClosings.jsx";
import { Empty, Modal, Page, useAction } from "../components/ui.jsx";
import { formatCents, centsToText, parseAmount, ACCOUNT_TYPES } from "../format.js";

const FIELDS = [
  { key: "name", label: "Nombre", required: true, maxLength: 80, first: true },
  { key: "type", label: "Tipo", type: "select", options: Object.entries(ACCOUNT_TYPES) },
  { key: "currency", label: "Moneda", maxLength: 3, minLength: 3, required: true, style: { textTransform: "uppercase", width: 80 } },
  { key: "opening_balance", label: "Saldo inicial", type: "amount" },
];
const blank = { name: "", type: "bank", currency: "EUR", opening_balance: "0" };
const formOf = (a) => ({ name: a.name, type: a.type, currency: a.currency, opening_balance: centsToText(a.opening_balance) });

export default function Cuentas() {
  const { asked, accounts, settings, refresh, notify } = useApp();
  const symbol = settings?.currency_symbol || "€";
  const unit = (a) => (a.currency === "EUR" ? symbol : a.currency);
  const [creating, setCreating] = useState(false);
  const [id, choose] = useSelected("account");
  const [closingVersion, setClosingVersion] = useState(0);
  const [run, busy] = useAction(notify);
  const chosen = accounts.find((a) => a.id === id);
  const rows = [...accounts].sort((a, b) => a.archived - b.archived);

  const payload = (values) => {
    const out = { ...values };
    if ("currency" in out) out.currency = out.currency.toUpperCase();
    if ("opening_balance" in out) out.opening_balance = out.opening_balance.trim() ? parseAmount(out.opening_balance) : 0;
    return out;
  };
  const save = async (values, text, send) => {
    const data = payload(values);
    if (data.opening_balance === null) { notify({ kind: "error", text: "El saldo inicial no es un importe." }); return false; }
    const out = await run(() => send(data), text);
    if (out) await refresh();
    return out;
  };
  const create = async (values) => { const out = await save(values, "Cuenta creada.", api.accounts.create); if (out) { setCreating(false); choose(out.id); } return !!out; };
  const patch = (a, values, text = "Cuenta guardada.") => save(values, text, (data) => api.accounts.update(a.id, data));
  const remove = async (a) => { if (await run(() => api.accounts.remove(a.id), "Cuenta borrada.")) { choose(""); refresh(); } };
  const movements = (a) => `#/movimientos?${new URLSearchParams({ from: "", account: a.id })}`;
  const menu = (a) => a && [
    { label: "Ver sus movimientos", icon: "lista", run: () => { window.location.hash = movements(a); } },
    { label: "Importar un extracto", icon: "subir", run: () => { window.location.hash = "#/importar"; } },
    { label: "Copiar dirección", icon: "copiar", run: () => copyAddress(`hoard://ledger/account/${a.id}`, notify) },
    null,
    { label: a.archived ? "Recuperar" : "Archivar", icon: "archivo", run: () => patch(a, { archived: !a.archived }, a.archived ? "Cuenta recuperada." : "Cuenta archivada.") },
    a.archived && { label: "Borrar", icon: "papelera", danger: true, run: () => remove(a) },
  ].filter((x) => x !== false);

  return (
    <Page title="Cuentas" wide actions={<button type="button" className="h-btn h-btn-1" aria-label="Nueva cuenta" onClick={() => setCreating(true)}><Icon16 n="mas" /><span className="k-no-m">Nueva cuenta</span></button>}
      inspector={chosen ? (
        <RecordForm key={chosen.id} id={chosen.id} initial={formOf(chosen)} fields={FIELDS} editor={{ kind: "account-form" }} busy={busy} title={chosen.name} items={() => menu(chosen)} onClose={() => choose("")}
          onSave={(values) => patch(chosen, values)} foot={<><span className="h-crece" /><a className="h-btn" href={movements(chosen)}>Ver sus movimientos</a></>}>
          <div className="k-importe">{formatCents(chosen.balance, unit(chosen))}</div>
        </RecordForm>
      ) : id && <Missing onClose={() => choose("")} />}>
      {rows.length ? <Records label="Cuentas" rows={rows} id={id} onChoose={choose} kind="account" type="table" titleOf={(a) => a.name} menu={menu} groupOf={(a) => (a.archived ? "Archivadas" : undefined)} dim={(a) => a.archived}
        columns={[
          { key: "name", name: "Cuenta", own: true, cell: (a) => a.name },
          { key: "type", name: "Tipo", cls: "k-dk", width: 140, cell: (a) => ACCOUNT_TYPES[a.type] || a.type },
          { key: "opening", name: "Saldo inicial", cls: "k-dk h-num num", width: 150, cell: (a) => formatCents(a.opening_balance, unit(a)) },
          { key: "balance", name: "Saldo", cls: "h-num num", width: 160, narrow: 130, cell: (a) => asked?.accounts.some((x) => x.id === a.id) ? <a className="k-link" href="#/">Poner el saldo</a> : <b className={a.balance < 0 && a.type !== "card" ? "k-malo" : "k-t1"}>{formatCents(a.balance, unit(a))}</b> },
        ]} /> : <Empty text="Todavía no hay cuentas" action={<button type="button" className="h-btn" onClick={() => setCreating(true)}>Nueva cuenta</button>} />}
      <div className="k-hoja-n">
        <AccountBalanceSnapshot onClosingSaved={() => setClosingVersion((n) => n + 1)} />
        <StatementClosings version={closingVersion} />
      </div>
      <Modal open={creating} title="Nueva cuenta" onClose={() => setCreating(false)}>
        <RecordForm initial={blank} fields={FIELDS} editor={{ kind: "account-new" }} busy={busy} submit="Crear" onCancel={() => setCreating(false)} onSave={create} />
      </Modal>
    </Page>
  );
}
