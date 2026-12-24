import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { useApp } from "../App.jsx";
import { Page, Section, MonthPicker, Empty } from "../components/ui.jsx";
import UpcomingFinances from "../components/UpcomingFinances.jsx";
import AskMoney from "../components/AskMoney.jsx";
import { familyLanguage } from "../components/FamilyArrival.jsx";
import { formatCents, dateLabel, monthLabel, monthEnd, thisMonth, ACCOUNT_TYPES } from "../format.js";
import { useCopilotContext, useCopilotRefresh } from "../copilot-hooks.js";

function Tile({ label, value, tone }) {
  return (
    <div className="panel">
      <div className="label" style={{ color: "var(--supporting-ink)" }}>{label}</div>
      <div className={`num text-[22px] font-semibold ${tone || ""}`}>{value}</div>
    </div>
  );
}

export function BudgetBars({ lines, symbol }) {
  const expense = lines.filter((l) => l.kind === "expense" && (l.spent > 0 || l.budget));
  if (!expense.length) return <p className="help">Sin gastos este mes.</p>;
  return (
    <ul className="space-y-3">
      {expense.map((l) => {
        const pct = l.budget ? Math.min(100, Math.round((l.spent / l.budget) * 100)) : 0;
        return (
          <li key={l.id || "none"}>
            <div className="flex items-baseline justify-between gap-2 text-[13px]">
              <span className="flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: l.color || "var(--bar-bg)" }} aria-hidden="true" />
                {l.name}
                {l.over && <span className="chip chip-danger">Superado</span>}
              </span>
              <span className={`num ${l.over ? "expense" : ""}`}>
                {formatCents(l.spent, symbol)}
                {l.budget != null && <span className="help"> / {formatCents(l.budget, symbol)}</span>}
              </span>
            </div>
            {l.budget != null ? (
              <div className={`bar mt-1 ${l.over ? "over" : ""}`} role="meter" aria-valuemin="0" aria-valuemax={l.budget} aria-valuenow={l.spent} aria-label={`${l.name}: ${l.pct}% del presupuesto`}>
                <span style={{ width: `${pct}%` }} />
              </div>
            ) : (
              <div className="help mt-0.5 text-[11px]">Sin presupuesto</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** forecast_month: where the balance will stand at the end of the month. */
function ForecastCard({ forecast, symbol }) {
  const [open, setOpen] = useState(false);
  if (!forecast?.ok) return null;
  const sym = forecast.currency === "EUR" ? symbol : forecast.currency;
  const en = familyLanguage() === "en";
  const kinds = en
    ? { receivable: "Invoice due", subscription: "Subscription", income: "Regular income", recurring: "Recurring payment", variable: "Other spending" }
    : { receivable: "Factura pendiente", subscription: "Suscripción", income: "Ingreso habitual", recurring: "Cargo recurrente", variable: "Resto de gastos" };
  return (
    <section className="panel mb-5" aria-label={en ? "Monthly forecast" : "Previsión del mes"}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="label" style={{ color: "var(--supporting-ink)" }}>{forecast.past
          ? (en ? "Closing balance" : "Saldo al cierre del mes")
          : (en ? "Projected month-end balance" : "Saldo previsto a fin de mes")}</span>
        <span className={`num text-[22px] font-semibold ${forecast.projected_end_cents < 0 ? "expense" : ""}`}>{forecast.projected_end_cents == null ? "—" : formatCents(forecast.projected_end_cents, sym)}</span>
      </div>
      {!forecast.past && <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
        <div><dt className="help">{en ? "Starting balance" : "Saldo de partida"}</dt><dd className="num">{forecast.today_balance_cents == null ? "—" : formatCents(forecast.today_balance_cents, sym)}</dd></div>
        <div><dt className="help">{en ? "Expected receipts" : "Entradas previstas"}</dt><dd className="num">{formatCents(forecast.expected_in_cents, sym)}</dd></div>
        <div><dt className="help">{en ? "Expected payments" : "Salidas previstas"}</dt><dd className="num">{formatCents(forecast.expected_out_cents, sym)}</dd></div>
      </dl>}
      {forecast.lines.length > 0 && (
        <>
          <button type="button" className="btn-link mt-2 text-[13px]" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? (en ? "Hide details" : "Ocultar detalle") : (en ? "Show forecast details" : "Ver partidas de la previsión")}
          </button>
          {open && (
            <div className="mt-2 overflow-x-auto"><table className="table">
              <thead><tr><th>{en ? "Date" : "Fecha"}</th><th>{en ? "Description" : "Concepto"}</th><th className="r">{en ? "Amount" : "Importe"}</th></tr></thead>
              <tbody>
                {forecast.lines.map((l, i) => (
                  <tr data-hoard-thing={l.uri} data-hoard-type="deadline" data-hoard-title={l.title || l.label} key={`${l.source}-${l.date}-${i}`}>
                    <td className="num whitespace-nowrap">{dateLabel(l.date)}</td>
                    <td>
                      {l.path ? <a href={l.path} className="btn-link font-semibold">
                        {l.label}{l.reference && ` · ${l.reference}`}
                      </a> : l.label}
                      <span className="chip ml-1">{kinds[l.kind]}</span>
                    </td>
                    <td className={`r num whitespace-nowrap ${l.amount_cents < 0 ? "expense" : "income"}`}>{formatCents(l.amount_cents, sym)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </>
      )}
      {forecast.overdue && (
        <details className="mt-3 border-t pt-3" style={{ borderColor: "var(--line)" }}>
          <summary className="cursor-pointer text-[13px] [overflow-wrap:anywhere]">
            {en ? "If overdue invoices are paid" : "Si cobras las facturas atrasadas"}{" "}
            <strong className="num">{formatCents(forecast.overdue.projected_end_cents, sym)}</strong>
          </summary>
          <p className="help mt-2 text-[12px]">
            {formatCents(forecast.overdue.amount_cents, sym)} {en ? "in overdue invoices" : "en facturas vencidas"}
          </p>
          <ul className="mt-1 divide-y divide-[var(--line)]">
            {forecast.overdue.lines.map((line) => (
              <li key={line.source} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-[13px]">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <a className="btn-link font-semibold" href={line.path}>
                    {line.label}{line.reference && ` · ${line.reference}`}
                  </a>
                  <div className="help">{dateLabel(line.date)}</div>
                </div>
                <span className="num">{formatCents(line.amount_cents, sym)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {forecast.note_currencies && <p className="help mt-2 text-[11px]">{en
        ? `Accounts in ${forecast.other_currencies.join(", ")} are shown separately in Ledger.`
        : forecast.note_currencies}</p>}
      <p className="help mt-2 text-[11px]">{en
        ? (forecast.past ? "Recorded balance at the end of the month."
          : "Includes invoices due from today, recurring income and payments, and a three-month average for other spending.")
        : forecast.note}</p>
    </section>
  );
}

const signed = (cents, symbol) => `${cents > 0 ? "+" : cents < 0 ? "−" : ""}${formatCents(Math.abs(cents), symbol)}`;

/** The month against the previous one (cut at the same day while the month is in progress) and the 3-month average. */
export function CompareCard({ data, symbol }) {
  const [all, setAll] = useState(false);
  if (!data) return null;
  const ref = data.in_progress ? data.previous_same_day : data.previous;
  const diff = data.expense_delta_previous;
  const rows = data.categories.filter((c) => c.spent || c.previous || c.average);
  const shown = all ? rows : rows.slice(0, 6);
  return (
    <Section title="Frente a meses anteriores">
      <div className="grid grid-cols-3 gap-2 text-[13px]">
        <div><div className="help text-[11px]">{data.in_progress ? `Hasta el día ${Number(data.cut.slice(8))}` : monthLabel(data.month)}</div><div className="num font-semibold">{formatCents(data.totals.expense, symbol)}</div></div>
        <div><div className="help text-[11px]">{monthLabel(data.previous_month)}{data.in_progress ? " (mismo día)" : ""}</div><div className="num">{formatCents(ref.expense, symbol)}</div></div>
        <div><div className="help text-[11px]">Media 3 meses</div><div className="num">{formatCents(data.average.expense, symbol)}</div></div>
      </div>
      <p className={`mt-2 text-[13px] ${diff > 0 ? "expense" : diff < 0 ? "income" : ""}`}>
        {diff === 0 ? "Igual que el mes anterior." : `${signed(diff, symbol)}${data.expense_pct_previous != null ? ` (${diff > 0 ? "+" : ""}${data.expense_pct_previous} %)` : ""} frente a ${monthLabel(data.previous_month)}${data.in_progress ? " a estas alturas" : ""}.`}
      </p>
      {rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="table">
            <thead><tr><th>Categoría</th><th className="r">Ahora</th><th className="r">Antes</th><th className="r">Diferencia</th></tr></thead>
            <tbody>
              {shown.map((c) => {
                const before = data.in_progress ? c.previous_same_day : c.previous;
                return (
                  <tr key={c.id || "none"}>
                    <td><span className="mr-2 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: c.color || "var(--bar-bg)" }} aria-hidden="true" />{c.name}</td>
                    <td className="r num whitespace-nowrap">{formatCents(c.spent, symbol)}</td>
                    <td className="r num whitespace-nowrap help">{formatCents(before, symbol)}</td>
                    <td className={`r num whitespace-nowrap ${c.delta_previous > 0 ? "expense" : c.delta_previous < 0 ? "income" : ""}`}>{signed(c.delta_previous, symbol)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length > 6 && <button type="button" className="btn-link mt-2 text-[13px]" onClick={() => setAll((v) => !v)}>{all ? "Ver menos" : `Ver las ${rows.length} categorías`}</button>}
        </div>
      )}
    </Section>
  );
}

export default function Resumen() {
  const { settings } = useApp();
  const en = familyLanguage() === "en";
  const symbol = settings?.currency_symbol || "€";
  const [month, setMonth] = useState(thisMonth());
  const [summary, setSummary] = useState(null);
  const [recent, setRecent] = useState([]);
  const [mail, setMail] = useState(null);
  const [forecastRequest, setForecastRequest] = useState(null);
  const [forecastAttempt, setForecastAttempt] = useState(0);
  const [compare, setCompare] = useState(null);
  const [error, setError] = useState(null);
  const [tick, setTick] = useState(0);   // bumped when the assistant finishes a turn
  const forecastKey = `${month}:${tick}:${forecastAttempt}`;
  const forecast = forecastRequest?.key === forecastKey ? forecastRequest : null;
  useCopilotRefresh(() => setTick((t) => t + 1));
  useCopilotContext(() => ({ view: { month } }));

  useEffect(() => {
    let alive = true;
    Promise.all([api.summary(month), api.entries.list({ from: `${month}-01`, to: monthEnd(month), limit: 8 })])
      .then(([s, r]) => { if (alive) { setSummary(s); setRecent(r.items); setError(null); } })
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [month, tick]);

  useEffect(() => {
    let alive = true;
    api.mail.spending(month).then((m) => alive && setMail(m)).catch(() => alive && setMail(null));
    return () => { alive = false; };
  }, [month, tick]);

  useEffect(() => {
    let alive = true;
    api.forecastMonth(month)
      .then((value) => { if (alive) setForecastRequest({ key: forecastKey, value }); })
      .catch(() => { if (alive) setForecastRequest({ key: forecastKey, error: true }); });
    return () => { alive = false; };
  }, [month, forecastKey]);

  useEffect(() => {
    let alive = true;
    api.compare(month).then((c) => alive && setCompare(c)).catch(() => alive && setCompare(null));
    return () => { alive = false; };
  }, [month, tick]);

  const [cash, setCash] = useState(null);
  useEffect(() => {
    let alive = true;
    setCash(null);
    if (month === thisMonth()) api.cash.line({ days: 30 }).then((c) => alive && setCash(c)).catch(() => {});
    return () => { alive = false; };
  }, [month, tick]);

  const active = (summary?.accounts || []).filter((a) => !a.archived);
  const total = active.reduce((s, a) => s + a.balance, 0);

  return (
    <Page title="Resumen" description={`Ingresos, gastos y presupuestos de ${monthLabel(month)}.`} actions={<MonthPicker value={month} onChange={setMonth} />}>
      {error && <p className="expense mb-4" role="alert">{error}</p>}
      {summary && (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Ingresos" value={formatCents(summary.income, symbol)} tone="income" />
            <Tile label="Gastos" value={formatCents(summary.expense, symbol)} tone="expense" />
            <Tile label="Neto del mes" value={formatCents(summary.net, symbol)} tone={summary.net < 0 ? "expense" : "income"} />
            <Tile label="Saldo total" value={formatCents(total, symbol)} />
          </div>
        </>
      )}
      {cash?.asked && <AskMoney cash={cash} onSaved={() => setTick((n) => n + 1)} className="mb-5" />}
      {cash?.missing_cents > 0 && <p className="panel mb-5 num" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }} role="status">
        {cash.short_from === cash.today ? (en ? "Already short by" : "Ya faltan") : (en ? `On ${dateLabel(cash.short_from)} short by` : `El ${dateLabel(cash.short_from)} faltan`)}{" "}
        <strong>{formatCents(cash.missing_cents, cash.currency === "EUR" ? symbol : cash.currency)}</strong>{" "}
        <a className="btn-link ml-2" href="#/prevision">{en ? "See how to get there" : "Ver cómo llegar"}</a>
      </p>}
      <UpcomingFinances refreshToken={tick} />
      {forecast?.value ? <ForecastCard forecast={forecast.value} symbol={symbol} />
        : <div className="panel mb-5">
          {forecast?.error ? <p className="help" role="alert">
            {en ? "The monthly forecast could not be loaded." : "No se pudo cargar la previsión del mes."}{" "}
            <button type="button" className="btn-link" onClick={() => setForecastAttempt((n) => n + 1)}>{en ? "Retry" : "Reintentar"}</button>
          </p> : <p className="help" role="status">{en ? "Loading the monthly forecast…" : "Cargando la previsión del mes…"}</p>}
        </div>}
      {summary && (
        <>
          {mail && mail.count > 0 && (
            <a href="#/correo" className="panel mb-5 flex flex-wrap items-baseline justify-between gap-2 no-underline" style={{ color: "inherit" }}>
              <span>
                <span className="label" style={{ color: "var(--supporting-ink)" }}>{month === thisMonth() ? "Del correo este mes" : `Del correo en ${monthLabel(month)}`}</span>
                <span className="help ml-2 text-[12px]">{mail.count} {mail.count === 1 ? "cobro apuntado" : "cobros apuntados"}{mail.by_merchant[0] ? ` · el mayor, ${mail.by_merchant[0].merchant}` : ""}</span>
              </span>
              <span className="num text-[18px] font-semibold expense">{formatCents(mail.spent_cents, symbol)}</span>
            </a>
          )}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[3fr_2fr]">
            <div className="space-y-4">
              <Section title="Presupuestos por categoría" aside={summary.budget.total > 0 && <span className="help num">{formatCents(summary.budget.spent, symbol)} de {formatCents(summary.budget.total, symbol)}</span>}>
                <BudgetBars lines={summary.categories} symbol={symbol} />
              </Section>
              <Section title="Últimos movimientos" aside={<a href="#/movimientos" className="btn-link text-[13px]">Ver todos</a>}>
                {recent.length ? (
                  <table className="table">
                    <thead><tr><th>Fecha</th><th>Concepto</th><th className="hidden sm:table-cell">Categoría</th><th className="r">Importe</th></tr></thead>
                    <tbody>
                      {recent.map((e) => (
                        <tr data-hoard-thing={`hoard://ledger/tx/${e.id}`} data-hoard-type="expense" data-hoard-title={e.counterparty || e.note || "Movimiento"} key={e.id}>
                          <td className="num whitespace-nowrap">{dateLabel(e.date)}</td>
                          <td>{e.counterparty || e.note || <span className="help">(sin concepto)</span>}<div className="help text-[11px] sm:hidden">{e.category_name || ""}</div></td>
                          <td className="hidden sm:table-cell">{e.category_name || <span className="help">—</span>}</td>
                          <td className={`r num whitespace-nowrap ${e.amount_cents < 0 ? "expense" : "income"}`}>{formatCents(e.amount_cents, symbol)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <Empty text="Todavía no hay movimientos este mes." action={<a href="#/movimientos" className="btn btn-primary">Apuntar el primero</a>} />
                )}
              </Section>
            </div>
            <div className="space-y-4">
            <Section title="Cuentas">
              {active.length ? (
                <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
                  {active.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2 py-2 text-[13px]">
                      <span>{a.name} <span className="chip ml-1">{ACCOUNT_TYPES[a.type] || a.type}</span></span>
                      <span className={`num font-semibold ${a.balance < 0 ? "expense" : ""}`}>{formatCents(a.balance, a.currency === "EUR" ? symbol : a.currency)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty text="Aún no tienes cuentas." action={<a href="#/cuentas" className="btn btn-primary">Crear una cuenta</a>} />
              )}
            </Section>
            <CompareCard data={compare} symbol={symbol} />
            </div>
          </div>
        </>
      )}
    </Page>
  );
}
