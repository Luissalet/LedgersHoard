// What Ledger puts on the family agenda (the hub's "Hoy" and the family calendar): subscription renewals and trial ends,
// invoices due or overdue, bills to pay that arrived by mail, recurring charges expected in the window, and shared debts older than 30 days.
import { z } from "zod";
import { db, getSetting } from "./db.js";
import { RO, tool } from "./agent-helpers.js";
import { today as todayLocal, daysBetween, addMonthsToDate, addDays } from "./dates.js";
import { formatCents } from "./money.js";
import { getSubscription, listSubscriptions, updateSubscription } from "./subscriptions.js";
import { recurringCandidates, merchantKey } from "./recurring.js";
import { merchantMatches } from "./mail-match.js";
import { filedAsPaper, unpaidBills } from "./bills.js";
import { oldDebts } from "./splits.js";
import { appLink } from "./family.js";
import { agendaError } from "./hoard-link.js";
import { getReceivable, markPaid, reopenReceivable, updateReceivable } from "./receivables.js";
import { acceptMail, getMail, undoMail } from "./mail-engine.js";

export const DEBT_AFTER_DAYS = 30;
const inRange = (day, from, to) => day >= from && day <= to;
const PERIOD_TEXT = {
  es: { monthly: "al mes", yearly: "al año", weekly: "a la semana" },
  en: { monthly: "per month", yearly: "per year", weekly: "per week" },
};
const PRIORITY_ORDER = { urgent: 0, high: 1, normal: 2, low: 3 };
const target = (path) => ({ path, url: appLink(path) });
// who sets the dates that cannot be moved from the calendar
const BY_SERVICE = { es: "La fecha la pone el servicio", en: "The service sets the date" };
const BY_SENDER = { es: "La fecha la pone quien envía la factura", en: "Whoever sends the bill sets the date" };
const BY_HABIT = { es: "Es una estimación, por los cargos anteriores", en: "It is an estimate, from the earlier charges" };

export const LATE_GRACE_DAYS = 5;

/** The next charge on or after `today` when the stored date already passed: one period at a time (the charge may simply not
 *  have reached the bank yet, or the date was never refreshed). `estimated` says the date is worked out, not read. */
export function nextChargeFrom(date, period, today) {
  if (!date || date >= today) return { date, estimated: false };
  let d = date;
  for (let i = 0; i < 400 && d < today; i++) {
    d = period === "yearly" ? addMonthsToDate(d, 12) : period === "weekly" ? addDays(d, 7) : addMonthsToDate(d, 1);
  }
  return { date: d, estimated: true };
}

/** A renewal weighs more the closer it is and the bigger its period (a yearly charge is a surprise; a monthly one is routine). */
export function renewalPriority(period, daysLeft) {
  if (period === "yearly") return daysLeft <= 3 ? "high" : daysLeft <= 14 ? "normal" : "low";
  return daysLeft <= 1 ? "normal" : "low";
}

export function agendaItems(from, to, _sphere = "", { today = todayLocal(), language = "es" } = {}) {
  const en = language.toLowerCase().startsWith("en");
  const periodText = PERIOD_TEXT[en ? "en" : "es"];
  const money = (cents, currency = "EUR") => en
    ? new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(cents / 100)
    : formatCents(cents, currency === "EUR" ? "€" : currency);
  const items = [];
  const subs = listSubscriptions();
  for (const s of subs) {
    const link = { ...target("#/suscripciones?subscription=" + encodeURIComponent(s.id)), uri: `hoard://ledger/subscription/${encodeURIComponent(s.id)}` };
    if (s.status === "cancelled" || s.status === "paused") continue;
    const text = s.amount_cents ? `${money(s.amount_cents, s.currency)} ${periodText[s.period] || ""}`.trim() : "";
    if (s.trial_end_date && inRange(s.trial_end_date, from, to)) {
      const left = daysBetween(today, s.trial_end_date);
      items.push({ id: `ledger:trial:${s.id}:${s.trial_end_date}`, title: en ? `Trial ends for ${s.merchant}` : `Termina la prueba de ${s.merchant}`, start: s.trial_end_date, all_day: true, kind: "deadline",
        priority: left <= 1 ? "urgent" : left <= 3 ? "high" : "normal", ...link, fixed: BY_SERVICE,
        detail: text ? (en ? `Then ${text}` : `Después se cobra ${text}`) : (en ? "Review before the trial ends" : "Cancela antes si no quieres seguir") });
    }
    if (s.next_charge_date && s.next_charge_date !== s.trial_end_date) {
      const late = s.next_charge_date < today ? daysBetween(s.next_charge_date, today) : 0;
      if (late > 0 && late <= LATE_GRACE_DAYS && inRange(today, from, to)) {
        // a charge that was due a few days ago and has not shown up: worth a look, today
        items.push({ id: `ledger:late:${s.id}:${s.next_charge_date}`, title: en ? `Charge not seen for ${s.merchant}` : `No ha llegado el cobro de ${s.merchant}`, start: today, all_day: true, kind: "followup",
          priority: "normal", ...link, can: ["move"], detail: `${en ? "Expected on" : "Se esperaba el"} ${s.next_charge_date}${text ? ", " + text : ""}` });
      } else {
        const next = nextChargeFrom(s.next_charge_date, s.period, today);
        if (inRange(next.date, from, to)) {
          items.push({ id: `ledger:renewal:${s.id}:${next.date}`, title: en ? `${s.merchant} renews` : `${s.merchant} se renueva`, start: next.date, all_day: true, kind: "renewal",
            priority: renewalPriority(s.period, daysBetween(today, next.date)), ...link, can: ["move"],
            detail: next.estimated ? `${text}${text ? ", " : ""}${en ? "Estimated date" : "fecha estimada"}` : text });
        }
      }
    }
  }
  const receivables = db().prepare(`SELECT id, client, due_date, remaining_cents, currency FROM receivable_balances
    WHERE status = 'pending' AND ((due_date >= ? AND due_date BETWEEN ? AND ?) OR (? AND due_date < ?))`)
    .all(today, from, to, Number(inRange(today, from, to)), today);
  for (const invoice of receivables) {
    const overdue = invoice.due_date < today;
    const id = encodeURIComponent(invoice.id);
    const label = overdue ? (en ? "Overdue invoice" : "Cobro vencido") : (en ? "Invoice due" : "Vence un cobro");
    const amount = money(invoice.remaining_cents, invoice.currency);
    items.push({ id: `ledger:receivable:${invoice.id}`, title: `${label}: ${invoice.client}`, start: overdue ? today : invoice.due_date,
      all_day: true, kind: overdue ? "followup" : "deadline", priority: overdue || invoice.due_date === today ? "urgent" : "normal",
      path: `#/cobros?receivable=${id}`, url: `hoard://ledger/receivable/${id}`, uri: `hoard://ledger/receivable/${id}`, can: ["move", "done"],
      detail: overdue ? `${amount}, ${en ? "due on" : "venció el"} ${invoice.due_date}` : amount });
  }
  // bills a mail asks to pay; the ones filed as a paper are already on the agenda with it
  const papers = [...(getSetting("cash.papers", null)?.items || [])];
  for (const { message_id, facts } of unpaidBills({ today })) {
    const late = facts.due_date < today;
    if (!(inRange(facts.due_date, from, to) || (late && inRange(today, from, to))) || filedAsPaper(facts, papers)) continue;
    items.push({ id: `ledger:bill:${message_id}`, title: `${late ? (en ? "Bill not paid" : "Factura sin pagar") : (en ? "Pay the bill" : "Pagar la factura")}: ${facts.merchant}`, start: late ? today : facts.due_date, all_day: true, kind: "deadline",
      priority: late || daysBetween(today, facts.due_date) <= 1 ? "urgent" : daysBetween(today, facts.due_date) <= 7 ? "high" : "normal", ...target("#/correo"), can: ["done"], fixed: BY_SENDER,
      detail: facts.amount_cents == null ? facts.order_ref || "" : money(facts.amount_cents, facts.currency || "EUR") });
  }
  // charges that repeat without being a subscription: the next one after the last seen, when it falls in the window
  for (const c of recurringCandidates({ to: today.slice(0, 7), months: 12 }).candidates) {
    if (c.variable || subs.some((s) => merchantMatches(c.counterparty, s.merchant) || merchantKey(c.counterparty) === s.merchant_key)) continue;
    const next = addMonthsToDate(c.last_date, c.frequency === "quarterly" ? 3 : 1);
    if (!inRange(next, from, to) || next < today) continue;
    items.push({ id: `ledger:expected:${merchantKey(c.counterparty)}:${next}`, title: en ? `Expected charge: ${c.counterparty}` : `Cargo previsto: ${c.counterparty}`, start: next, all_day: true, kind: "other",
      priority: "low", fixed: BY_HABIT, ...target(`#/movimientos?${new URLSearchParams({ from: "", text: c.counterparty })}`),
      detail: money(c.latest_amount_cents, c.currency) });
  }
  // what people owe the user for over a month: shown today (and every day it stays open) while the window reaches today
  if (inRange(today, from, to)) {
    for (const d of oldDebts(DEBT_AFTER_DAYS, today)) {
      items.push({ id: `ledger:debt:${d.person_ref || d.person}:${d.since}`, title: en ? `${d.person} owes you ${d.balance}` : `${d.person} te debe ${d.balance}`, start: today, all_day: true, kind: "followup",
        priority: daysBetween(d.since, today) > 90 ? "high" : "normal", ...target("#/compartidos"),
        detail: `${en ? "Since" : "Desde el"} ${d.since}` });
    }
  }
  return items.sort((a, b) => a.start.localeCompare(b.start) ||
    PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.title.localeCompare(b.title));
}

const gone = () => { throw agendaError("gone", "Eso ya no está en Ledger", "That is no longer in Ledger"); };

/**
 * What the family calendar changes here: the day of an invoice or of the next charge, an invoice collected, a bill paid
 * (which records its movement). Each one answers with what puts it back.
 */
export async function changeAgenda({ action, kind, ref, start }) {
  const day = start?.slice(0, 10);
  const refused = (error) => { throw agendaError("conflict", error.message, error.message); };
  if (kind === "receivable") {
    const invoice = getReceivable(ref) || gone();
    if (action === "move") {
      try { updateReceivable(ref, { due_date: day }); } catch (error) { refused(error); }
      return { undo: { action: "move", start: invoice.due_date } };
    }
    if (action === "done") {
      if (invoice.status !== "paid") markPaid(ref);
      return { undo: { action: "reopen" } };
    }
    if (action === "reopen") { reopenReceivable(ref); return { undo: { action: "done" } }; }
  }
  if ((kind === "renewal" || kind === "late") && action === "move") {
    const id = ref.replace(/:\d{4}-\d{2}-\d{2}$/, ""), sub = getSubscription(id) || gone();
    updateSubscription(id, { next_charge_date: day });
    return { id: `ledger:renewal:${id}:${day}`, undo: { action: "move", start: sub.next_charge_date } };
  }
  if (kind === "bill") {
    const mail = getMail(ref) || gone();
    if (action === "done") {
      if (mail.state !== "recorded") { try { await acceptMail(ref); } catch (error) { refused(error); } }
      return { undo: { action: "reopen" } };
    }
    if (action === "reopen") { try { undoMail(ref, { confirm: true }); } catch (error) { refused(error); } return { undo: { action: "done" } }; }
  }
  throw agendaError("fixed", "Eso no se cambia desde el calendario", "That cannot be changed from the calendar");
}

const agendaInput = z.object({ language: z.string().default("es") });

export function upcomingFinances(input = {}) {
  const { language } = agendaInput.parse(input);
  const from = todayLocal();
  const to = addDays(from, 14);
  return { from, to, items: agendaItems(from, to, "", { today: from, language }) };
}

export const UPCOMING_FINANCES_TOOL = tool("upcoming_finances",
  "Upcoming financial due dates. Próximos vencimientos de Ledger.\nLists invoices, subscriptions, expected charges and shared debts with direct links.\nSinónimos: agenda de pagos, cobros vencidos, recibos próximos", agendaInput, RO, upcomingFinances);

