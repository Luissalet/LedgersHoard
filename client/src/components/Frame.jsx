import React, { useEffect } from "react";
import { useApp } from "../context.js";
import { formatCents } from "../format.js";
import { english } from "../i18n.js";
import { Icon16 } from "./kit.jsx";
import { Waiting } from "./ProposalMarks.jsx";

// The five places of the window, each with the pages that belong to it.
export const SECTIONS = [
  { path: "resumen", label: "Resumen", icon: "medidor", pages: [["resumen", "Resumen"]] },
  { path: "movimientos", label: "Movimientos", icon: "lista", pages: [["movimientos", "Movimientos", "lista"], ["compartidos", "Compartidos", "gente"], ["importar", "Importar", "subir"], ["correo", "Correo", "correo"]] },
  { path: "cuentas", label: "Cuentas", icon: "cartera", pages: [["cuentas", "Cuentas", "cartera"], ["categorias", "Categorías", "etiqueta"]] },
  { path: "prevision", label: "Por venir", icon: "plazo", pages: [["prevision", "Previsión", "camino"], ["suscripciones", "Suscripciones", "girar"], ["cobros", "Cobros", "factura"], ["ahorro", "Ahorro", "mira"]] },
  { path: "informes", label: "Informes", icon: "barras", pages: [["informes", "Informes"]] },
];
export const PAGE_PATHS = [...SECTIONS.flatMap((s) => s.pages.map(([path]) => path)), "ajustes"];
const sectionOf = (page) => SECTIONS.find((s) => s.pages.some(([path]) => path === page));

function TopBar({ title, side }) {
  const { route, openPalette, undoStack, undoLast, theme, setTheme, pane, setPane } = useApp();
  const last = undoStack[undoStack.length - 1];
  const here = sectionOf(route);
  return (
    <header className="h-barra h-arriba">
      {(side || pane) && <button type="button" className="h-btn h-btn-0 h-btn-i k-solo-m" aria-label={pane ? "Volver" : "Abrir la lista de secciones"}
        onClick={() => setPane(pane ? "" : "lateral")}><Icon16 n={pane ? "atras" : "lista"} /></button>}
      <a className="k-marca" href="#/resumen"><i className="h-canal" /><b translate="no">Ledger</b></a>
      <nav className="k-sitio" aria-label="Secciones">
        {SECTIONS.map((s) => <a key={s.path} href={`#/${s.path}`} aria-current={s === here ? "page" : undefined}>{s.label}</a>)}
      </nav>
      <b className="k-solo-m h-crece k-corta">{title}</b>
      <button type="button" className="h-btn k-hacer" onClick={openPalette}>
        <Icon16 n="buscar" /><span className="h-crece k-corta">Buscar o hacer</span><kbd className="h-tecl">Ctrl K</kbd>
      </button>
      <div className="k-fin">
        <Waiting />
        <button type="button" className="h-btn h-btn-0 h-btn-i k-solo-m" onClick={openPalette} aria-label="Buscar o hacer"><Icon16 n="buscar" /></button>
        <button type="button" className="h-btn h-btn-0 h-btn-i" disabled={!last} onClick={undoLast} style={{ boxShadow: "none" }}
          aria-label="Deshacer" title={last ? `Deshacer: ${last.label}` : "Deshacer"}><Icon16 n="deshacer" /></button>
        <button type="button" className="h-btn h-btn-0 h-btn-i" onClick={() => setTheme(theme === "light" ? "dark" : "light")}
          aria-label="Claro u oscuro" title="Claro u oscuro"><Icon16 n="tema" /></button>
        <a className="h-btn h-btn-0 h-btn-i" href="#/ajustes" aria-current={route === "ajustes" ? "page" : undefined} aria-label="Ajustes" title="Ajustes"><Icon16 n="ajustes" /></a>
      </div>
    </header>
  );
}

function StatusBar({ status }) {
  const { accounts = [], asked, settings, language, setLanguage, mail } = useApp();
  const sums = new Map();
  for (const a of accounts) if (!a.archived) sums.set(a.currency, (sums.get(a.currency) || 0) + a.balance);
  return (
    <footer className="h-estado h-barra h-abajo">
      {status && <span className="k-corta" aria-live="polite">{status}</span>}
      <span className="h-crece" />
      {mail?.review_count > 0 && <a href="#/correo">{mail.review_count === 1 ? "1 cobro del correo por revisar" : `${mail.review_count} cobros del correo por revisar`}</a>}
      {sums.size > 0 && !asked?.accounts.length && <a className="num" href="#/cuentas">Saldo {[...sums].map(([currency, cents]) => formatCents(cents, currency === "EUR" ? settings?.currency_symbol || "€" : currency)).join(", ")}</a>}
      <button type="button" translate="no" onClick={() => setLanguage(language === "es" ? "en" : "es")}>{english() ? "Español" : "English"}</button>
    </footer>
  );
}

// The window: bar, side panel, content, inspector and status. A page fills the parts it uses.
export default function Frame({ title, side, tools, notice, inspector, inspectorLabel, status, children, className = "", flat = false, bare = false }) {
  const { route, pane, error, refresh } = useApp();
  const here = sectionOf(route);
  const sisters = here?.pages.length > 1 ? here.pages : null;
  // The assistant's button stands beside the inspector, never on its buttons.
  useEffect(() => {
    const root = document.documentElement;
    const place = () => {
      const narrow = window.innerWidth <= 760;
      const panel = narrow ? 0 : document.querySelector(".k-app > .h-inspector")?.offsetWidth || 0;
      root.style.setProperty("--hoard-copilot-right", `${panel + 12}px`);
      const below = narrow && pane === "inspector" ? document.querySelector(".k-pie")?.offsetHeight || 0 : 0;
      root.style.setProperty("--hoard-copilot-bottom", narrow ? `${below + 64}px` : "38px");
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  });
  const hasSide = !!(side || sisters);
  const missing = [!hasSide && "lateral", !inspector && "inspector"].filter(Boolean).join(" ");
  return (
    <div className={`h-app k-app ${className}`} data-sin={missing} data-ve={pane || undefined}>
      <TopBar title={title} side={hasSide} />
      {hasSide && (
        <aside className="h-lateral h-panel" aria-label={here?.label || title}>
          {sisters && <SideGroup>{sisters.map(([path, label, icon]) => <SideRow key={path} href={`#/${path}`} icon={icon} here={path === route}>{label}</SideRow>)}</SideGroup>}
          {side}
        </aside>
      )}
      <main id="main" className="h-centro" tabIndex={-1}>
        {tools && <div className={bare ? "h-herr k-no-m" : "h-herr"}>{tools}</div>}
        {error && <div className="h-aviso k-aviso-x" role="alert"><span className="h-crece">No se pudo cargar: {error}</span><button type="button" className="h-btn h-btn-0 h-btn-s" onClick={refresh}>Reintentar</button></div>}
        {notice}
        {flat ? children : <div className="h-rueda">{children}</div>}
      </main>
      {inspector && <aside className="h-inspector h-panel" aria-label={inspectorLabel || "Detalle"}>{inspector}</aside>}
      <StatusBar status={status} />
      <nav className="k-abajo" aria-label="Secciones">
        {SECTIONS.map((s) => <a key={s.path} href={`#/${s.path}`} aria-current={s === here ? "page" : undefined}><Icon16 n={s.icon} size={18} />{s.label}</a>)}
      </nav>
    </div>
  );
}

export function SideGroup({ title, children, action }) {
  return <div className="k-grupo" role="group" aria-label={title}>{title && <h3>{title}{action}</h3>}{children}</div>;
}

export function SideRow({ href, onClick, here, n, icon, dot, children, alert, own, ...rest }) {
  const inner = <>{icon && <Icon16 n={icon} />}{dot !== undefined && <i className="k-punto" data-look="data" style={{ background: dot || "var(--hoard-tinta-off)" }} />}
    <span className="h-crece" translate={own ? "no" : undefined}>{children}</span>{n !== undefined && n !== null && <small className={alert ? "k-alerta" : ""}>{n}</small>}</>;
  return href ? <a className="h-fila" href={href} aria-current={here || undefined} {...rest}>{inner}</a>
    : <button type="button" className="h-fila" aria-pressed={!!here} onClick={onClick} {...rest}>{inner}</button>;
}
