import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, takeStep } from "./api.js";
import { installAppDock } from "./app-dock.js";
import { Toast } from "./components/ui.jsx";
import { useCopilotRefresh } from "./copilot-hooks.js";
import { onTurnEnd } from "./copilot-context.js";
import Resumen from "./pages/Resumen.jsx";
import Movimientos from "./pages/Movimientos.jsx";
import Cuentas from "./pages/Cuentas.jsx";
import Categorias from "./pages/Categorias.jsx";
import Importar from "./pages/Importar.jsx";
import Informes from "./pages/Informes.jsx";
import Prevision from "./pages/Prevision.jsx";
import Compartidos from "./pages/Compartidos.jsx";
import Correo from "./pages/Correo.jsx";
import Suscripciones from "./pages/Suscripciones.jsx";
import Cobros from "./pages/Cobros.jsx";
import Ajustes from "./pages/Ajustes.jsx";
import SavingsGoals from "./pages/SavingsGoals.jsx";
import { isEnglish } from "./product-api.js";

const PAGES = [
  { path: "resumen", label: "Resumen", englishLabel: "Summary", icon: "M3 12h18M3 6h18M3 18h12", component: Resumen },
  { path: "movimientos", label: "Movimientos", englishLabel: "Movements", icon: "M4 7h16M4 12h16M4 17h10", component: Movimientos },
  { path: "compartidos", label: "Compartidos", englishLabel: "Shared expenses", icon: "M8 11a3 3 0 100-6 3 3 0 000 6zM16 11a3 3 0 100-6 3 3 0 000 6zM2 20c0-3 3-5 6-5s6 2 6 5M14 15c3 0 8 1 8 5", component: Compartidos },
  { path: "cuentas", label: "Cuentas", englishLabel: "Accounts", icon: "M3 7h18v12H3zM3 11h18", component: Cuentas },
  { path: "categorias", label: "Categorías", englishLabel: "Categories", icon: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z", component: Categorias },
  { path: "importar", label: "Importar", englishLabel: "Import", icon: "M12 4v12m0 0l-4-4m4 4l4-4M4 20h16", component: Importar },
  { path: "informes", label: "Informes", englishLabel: "Reports", icon: "M4 20V10m5 10V4m5 16v-8m5 8V7", component: Informes },
  { path: "prevision", label: "Previsión", englishLabel: "Forecast", icon: "M3 18l6-6 4 3 8-9M17 6h4v4", component: Prevision },
  { path: "ahorro", label: "Objetivos de ahorro", englishLabel: "Savings goals", icon: "M4 8h16v12H4zM7 8V5h10v3M10 12h4", component: SavingsGoals },
  { path: "correo", label: "Correo", englishLabel: "Mail", icon: "M3 6h18v12H3zM3 7l9 7 9-7", component: Correo },
  { path: "suscripciones", label: "Suscripciones", englishLabel: "Subscriptions", icon: "M4 12a8 8 0 0114-5.3M20 12a8 8 0 01-14 5.3M18 3v4h-4M6 21v-4h4", component: Suscripciones },
  { path: "cobros", label: "Cobros", englishLabel: "Receivables", icon: "M6 3h9l4 4v14H6zM9 12h7M9 16h5M9 8h3", component: Cobros },
  { path: "ajustes", label: "Ajustes", englishLabel: "Settings", icon: "M12 8a4 4 0 100 8 4 4 0 000-8zM4 12h2m12 0h2M12 4v2m0 12v2", component: Ajustes },
];

const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

function useHashRoute() {
  const read = () => (window.location.hash.replace(/^#\/?/, "").split("?")[0].split("/")[0] || "resumen");
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

function Icon({ d }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export default function App() {
  const route = useHashRoute();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);

  const refresh = useCallback(async () => {
    try {
      setState(await api.state());
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => installAppDock({ api, refresh, pages: PAGES.map((p) => p.path) }), [refresh]);
  useCopilotRefresh(refresh);   // the assistant finished a turn: accounts, categories and settings may have changed

  const steps = useRef([]);
  // Done, with its way back: the server numbers what each request wrote and the notice offers to undo it.
  const notify = useCallback((message) => {
    const step = message?.kind === "error" ? null : takeStep();
    if (step) steps.current = [...steps.current.filter((s) => s !== step).slice(-19), step];
    setToast(message && { ...message, undo: step });
  }, []);
  const undo = useCallback(async (step) => {
    setToast(null);
    steps.current = steps.current.filter((s) => s !== step);
    try {
      await api.undo(step);
      takeStep();
      onTurnEnd();      // every open view reads itself again
      setToast({ kind: "ok", text: isEnglish() ? "Undone." : "Deshecho." });
    } catch (e) {
      setToast({ kind: "error", text: e.message });
    }
  }, [refresh]);
  // Ctrl+Z outside a field takes back the last change made in this window, one at a time.
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z" || e.defaultPrevented) return;
      if (e.target.closest?.("input, textarea, select, [contenteditable=true], [role=dialog], [role=alertdialog]")) return;
      const last = steps.current[steps.current.length - 1];
      if (!last) return;
      e.preventDefault();
      undo(last);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);
  const value = useMemo(() => ({ ...(state || {}), ready: !!state, refresh, notify }), [state, refresh, notify]);

  const page = PAGES.find((p) => p.path === route) || PAGES[0];
  const Component = page.component;

  return (
    <AppContext.Provider value={value}>
      <div className="min-h-dvh md:grid md:grid-cols-[224px_minmax(0,1fr)]">
        <aside className="sticky top-0 z-10 border-b md:h-dvh md:border-b-0 md:border-r" style={{ background: "var(--sidebar)", borderColor: "var(--line)" }}>
          <div className="flex items-center gap-2 px-4 py-3 md:px-5 md:py-5">
            <img src="/icon-192.png" alt="" className="h-8 w-8 rounded-md" width="32" height="32" />
            <div className="leading-tight">
              <div className="text-[15px] font-semibold">Ledger's Hoard</div>
              <div className="help text-[11px]">{isEnglish() ? "Household ledger" : "Cuentas de casa"}</div>
            </div>
          </div>
          <nav aria-label={isEnglish() ? "Sections" : "Secciones"} className="flex gap-1 overflow-x-auto px-3 pb-2 md:flex-col md:px-3">
            {PAGES.map((p) => (
              <a key={p.path} href={`#/${p.path}`} className="nav-link shrink-0 text-[13px]" aria-current={p.path === page.path ? "page" : undefined}>
                <Icon d={p.icon} />
                {isEnglish() && p.englishLabel ? p.englishLabel : p.label}
              </a>
            ))}
          </nav>
        </aside>
        <main className="min-w-0">
          {error && (
            <div className="m-4 rounded-md border p-4 text-[13px]" style={{ background: "var(--danger-bg)", color: "var(--danger-ink)", borderColor: "var(--danger-line)" }} role="alert">
              No se pudo cargar el estado: {error}. <button type="button" className="btn-link" onClick={refresh}>Reintentar</button>
            </div>
          )}
          {state ? <Component key={page.path} /> : !error && <p className="help p-8">Cargando…</p>}
        </main>
      </div>
      <Toast message={toast} onClose={() => setToast(null)} onUndo={undo} undoLabel={isEnglish() ? "Undo" : "Deshacer"} />
    </AppContext.Provider>
  );
}
