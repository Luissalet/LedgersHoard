import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, takeStep } from "./api.js";
import { installAppDock } from "./app-dock.js";
import { AppContext } from "./context.js";
import { onTurnEnd } from "./copilot-context.js";
import { useCopilotRefresh } from "./copilot-hooks.js";
import { english, saveLanguage } from "./i18n.js";
import { currentTheme, saveTheme } from "./theme.js";
import { PAGE_PATHS } from "./components/Frame.jsx";
import Gestures from "./components/Gestures.jsx";
import { Toast } from "./components/ui.jsx";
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

export { useApp } from "./context.js";

const PAGES = {
  resumen: Resumen, movimientos: Movimientos, compartidos: Compartidos, cuentas: Cuentas, categorias: Categorias, importar: Importar,
  informes: Informes, prevision: Prevision, ahorro: SavingsGoals, correo: Correo, suscripciones: Suscripciones, cobros: Cobros, ajustes: Ajustes,
};

function useHashRoute() {
  const read = () => (window.location.hash.replace(/^#\/?/, "").split("?")[0].split("/")[0] || "resumen");
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return PAGES[route] ? route : "resumen";
}

const typing = (node) => node instanceof Element && !!node.closest("input, textarea, select, [contenteditable=true]");

export default function App() {
  const route = useHashRoute();
  const [state, setState] = useState(null);
  const [mail, setMail] = useState(null);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);
  const [pane, setPane] = useState("");
  const [theme, setThemeState] = useState(currentTheme);
  const [language, setLanguageState] = useState(english() ? "en" : "es");
  const [undoStack, setUndoStack] = useState([]);
  useEffect(() => setPane(""), [route]);      // another place: its content first

  const refresh = useCallback(async () => {
    try {
      setState(await api.state());
      setError(null);
    } catch (e) {
      setError(e.message);
    }
    api.mail.status().then(setMail).catch(() => {});
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => installAppDock({ api, refresh, pages: PAGE_PATHS }), [refresh]);
  useCopilotRefresh(refresh);   // the assistant finished a turn: accounts, categories and settings may have changed

  // Done, with its way back: the server numbers what each request wrote and the notice offers to undo it.
  const notify = useCallback((message) => {
    const step = message?.kind === "error" ? null : takeStep();
    if (step) setUndoStack((stack) => [...stack.filter((s) => s.id !== step).slice(-19), { id: step, label: message.text }]);
    setToast(message && { ...message, undo: !!step });
  }, []);
  const undoing = useRef(false);
  const undoLast = useCallback(async () => {
    const last = undoStack[undoStack.length - 1];
    if (!last || undoing.current) return;
    undoing.current = true;
    try {
      await api.undo(last.id);
      takeStep();
      setToast({ kind: "ok", text: "Deshecho." });
      onTurnEnd();      // every open view reads itself again
    } catch (e) {
      setToast({ kind: "error", text: e.message });
    } finally {
      setUndoStack((stack) => stack.filter((s) => s !== last));
      undoing.current = false;
    }
  }, [undoStack]);
  useEffect(() => {
    const onKey = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== "z" || typing(event.target)) return;
      event.preventDefault();
      undoLast();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undoLast]);

  const setTheme = useCallback((next) => { saveTheme(next); setThemeState(next); }, []);
  const setLanguage = useCallback((next) => { saveLanguage(next); setLanguageState(next); }, []);
  const openPalette = useCallback(() => window.hoardGestures?.palette?.(), []);
  const value = useMemo(() => ({
    ...(state || {}), ready: !!state, refresh, notify, route, error, mail, pane, setPane, theme, setTheme, language, setLanguage, undoStack, undoLast, openPalette,
  }), [state, refresh, notify, route, error, mail, pane, theme, setTheme, language, setLanguage, undoStack, undoLast, openPalette]);

  const Component = PAGES[route];
  return (
    <AppContext.Provider value={value}>
      <button type="button" className="h-btn k-saltar" onClick={() => document.getElementById("main")?.focus()}>Ir al contenido</button>
      {state ? <Component key={`${route}-${language}`} /> : error ? (
        <div className="h-vacio" role="alert"><b>No se pudo cargar: {error}</b><button type="button" className="h-btn" onClick={refresh}>Reintentar</button></div>
      ) : <div className="h-vacio"><span className="h-carga" role="status">Cargando</span></div>}
      {state && <Gestures />}
      <Toast message={toast} onClose={() => setToast(null)} onUndo={undoLast} />
    </AppContext.Provider>
  );
}
