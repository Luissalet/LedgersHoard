import { useEffect, useRef } from "react";
import { api } from "../api.js";
import { useApp } from "../context.js";
import { dateShort, formatCents } from "../format.js";
import { english, translate } from "../i18n.js";
import { ICON_PATHS } from "./kit.jsx";

// What the open page can do with the things it shows: pages put a function here, Ctrl K and the quick look read it.
export const onScreen = { itemsFor: () => [], pick: null };

const go = (hash) => { window.location.hash = hash; };
const row = (it, extra = {}) => ({ id: it.label, title: english() ? translate(it.label) : it.label, icon: ICON_PATHS[it.icon], keywords: it.words || "", keys: it.keys, danger: it.danger, run: it.run, ...extra });
/** Open the form that writes one more movement: "gasto", "ingreso" or "traspaso". */
export const write = (what) => { go(`#/movimientos?nuevo=${what}`); };

function globalItems({ language, setLanguage, theme, setTheme, undoStack, undoLast }) {
  const last = undoStack[undoStack.length - 1];
  return [
    { label: "Apuntar un gasto", icon: "mas", words: "nuevo pago compra expense new spend", run: () => write("gasto") },
    { label: "Apuntar un ingreso", icon: "mas", words: "nuevo cobro nomina income new", run: () => write("ingreso") },
    { label: "Traspaso entre cuentas", icon: "cambio", words: "mover dinero transfer move", run: () => write("traspaso") },
    { label: "Importar un extracto", icon: "subir", words: "banco csv ofx bank statement import", run: () => go("#/importar") },
    { label: "Resumen", icon: "medidor", words: "mes inicio month summary home", run: () => go("#/resumen") },
    { label: "Movimientos", icon: "lista", words: "gastos ingresos entries", run: () => go("#/movimientos") },
    { label: "Compartidos", icon: "gente", words: "deudas reparto shared split debts", run: () => go("#/compartidos") },
    { label: "Correo", icon: "correo", words: "mail recibos receipts", run: () => go("#/correo") },
    { label: "Cuentas", icon: "cartera", words: "saldo banco accounts balance", run: () => go("#/cuentas") },
    { label: "Categorías", icon: "etiqueta", words: "presupuesto budget categories", run: () => go("#/categorias") },
    { label: "Previsión", icon: "camino", words: "caja escenario forecast cash", run: () => go("#/prevision") },
    { label: "Suscripciones", icon: "girar", words: "subscriptions renovaciones", run: () => go("#/suscripciones") },
    { label: "Cobros", icon: "factura", words: "facturas clientes invoices receivables", run: () => go("#/cobros") },
    { label: "Ahorro", icon: "mira", words: "objetivos savings goals", run: () => go("#/ahorro") },
    { label: "Informes", icon: "barras", words: "año anual reports year", run: () => go("#/informes") },
    { label: "Ajustes", icon: "ajustes", words: "configuracion settings preferences", run: () => go("#/ajustes") },
    last && { label: `Deshacer: ${last.label}`, icon: "deshacer", words: "atras undo back", run: undoLast },
    { label: "Claro u oscuro", icon: "tema", words: "tema theme dark light", run: () => setTheme(theme === "light" ? "dark" : "light") },
    { label: language === "es" ? "English" : "Español", icon: "sigue", words: "idioma language ingles english español spanish", run: () => setLanguage(language === "es" ? "en" : "es") },
  ].filter(Boolean);
}

// Space, Ctrl K, the tray and dragging come from the family; here Ledger tells them what it can do.
export default function Gestures() {
  const app = useApp();
  const now = useRef(app);
  now.current = app;
  useEffect(() => {
    const g = window.hoardGestures ||= {};
    g.ctrlK = true;
    g.actions = (things) => [
      ...(things.length ? onScreen.itemsFor(things).filter(Boolean).map((it) => row(it)) : []),
      ...globalItems(now.current).map((it) => row(it, things.length ? { quiet: true, weight: -3 } : { weight: 2 })),
    ];
    g.open = (thing) => {
      const place = { tx: "movimientos?tx=", account: "cuentas?account=", category: "categorias?category=", subscription: "suscripciones?subscription=", receivable: "cobros?receivable=", scenario: "prevision?scenario=" }[thing.kind];
      if (thing.app !== "ledger" || !place) return false;
      go(`#/${place}${encodeURIComponent(thing.id)}`);
      return true;
    };
    let drop = null;
    const ready = () => {
      drop?.();
      drop = window.hoardGestures?.provide?.("ledger-movements", async (text) => {
        if (text.trim().length < 2) return [];
        const { settings, accounts = [] } = now.current;
        const found = await api.entries.list({ text: text.trim(), limit: 7 });
        const unit = (entry) => { const c = accounts.find((a) => a.id === entry.account_id)?.currency || "EUR"; return c === "EUR" ? settings?.currency_symbol || "€" : c; };
        return found.items.map((entry) => ({
          id: `tx:${entry.id}`, group: english() ? "Movements" : "Movimientos", title: entry.counterparty || entry.note || (english() ? "No description" : "Sin concepto"), icon: "document", always: true, weight: 6,
          detail: formatCents(entry.amount_cents, unit(entry)), after: dateShort(entry.date), run: () => go(`#/movimientos?tx=${encodeURIComponent(entry.id)}`),
        }));
      });
    };
    ready();
    const look = (event) => onScreen.pick?.(event.detail?.uri);
    document.addEventListener("hoard-gestures", ready);
    document.addEventListener("hoard-look", look);
    return () => { drop?.(); document.removeEventListener("hoard-gestures", ready); document.removeEventListener("hoard-look", look); };
  }, []);
  return null;
}
