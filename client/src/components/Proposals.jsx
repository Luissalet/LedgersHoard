// What an agent proposes and nobody has decided yet, on the page it is about: the movements, the categories, the
// subscriptions, the invoices or the scenarios. The list of changes is the shared script's element, served by this app.
import React, { useEffect, useState } from "react";
import { onTurnEnd } from "../copilot-context.js";
import { dateLabel, formatCents, monthLabel } from "../format.js";
import { english, translate } from "../i18n.js";
import { Section } from "./ui.jsx";

const SCRIPT = "/api/family/proposals.js";
const WORDS = { active: "Activa", trial: "Prueba", cancelled: "Cancelada", paused: "Pausada", pending: "Pendiente", paid: "Cobrado", monthly: "Cada mes", yearly: "Cada año", weekly: "Cada semana", quarterly: "Cada tres meses", once: "Una vez", expense: "Gasto", income: "Ingreso" };

/** How a proposed value reads: «12,50 €», «19/12/2026», «Supermercado». */
function describe(value, change) {
  const field = String(change?.path || "").split("/").pop(), cents = (n) => formatCents(Math.round(n * 100), "").trim();
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) return value.map((v) => (typeof v === "object" ? v.title || v.id : v)).join(", ") || null;
  if (typeof value === "object") return [value.counterparty || value.label || value.title || value.name || value.merchant || value.client,
    value.amount == null ? "" : cents(value.amount), value.date ? dateLabel(value.date) : ""].filter(Boolean).join(" · ") || null;
  if (/^(amount|budget)$/.test(field) && typeof value === "number") return cents(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dateLabel(value);
  if (/^\d{4}-\d{2}$/.test(value)) return monthLabel(value);
  if (typeof value === "boolean") return english() ? (value ? "Yes" : "No") : value ? "Sí" : "No";
  return WORDS[value] ? (english() ? translate(WORDS[value]) : WORDS[value]) : null;
}

/** `kind`: tx, category, subscription, receivable or scenario. Nothing while there is nothing waiting. */
export default function Proposals({ kind }) {
  const [uris, setUris] = useState([]);
  useEffect(() => {
    let live = true;
    const mine = (uri) => uri?.startsWith(`hoard://ledger/${kind}/`);
    const read = () => fetch("/api/family/proposals").then((r) => r.json()).then(({ proposals = [] }) => {
      if (!live) return;
      const found = [...new Set(proposals.filter((p) => p.counts?.pending && mine(p.uri)).map((p) => p.uri))];
      if (found.length) import(/* @vite-ignore */ SCRIPT.slice(0)).then(() => { if (window.hoardProposals) window.hoardProposals.describe = describe; }).catch(() => {});
      // once shown they stay, so that the last decision can still be undone
      setUris((before) => (found.every((x) => before.includes(x)) ? before : [...new Set([...before, ...found])]));
    }).catch(() => {});
    read();
    const timer = setInterval(() => { if (!document.hidden) read(); }, 20000);
    const applied = (event) => { if (mine(event.detail?.uri)) onTurnEnd(); };
    document.addEventListener("hoard-proposal-applied", applied);
    return () => { live = false; clearInterval(timer); document.removeEventListener("hoard-proposal-applied", applied); };
  }, [kind]);
  if (!uris.length) return null;
  return <div className="mb-4" data-testid="proposals"><Section title="Propuestas"><div className="grid gap-4">{uris.map((uri) => <hoard-proposal key={uri} uri={uri} lang={english() ? "en" : "es"} />)}</div></Section></div>;
}
