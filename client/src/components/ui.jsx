import React, { useEffect, useRef, useState } from "react";
import { addMonths, monthLabel } from "../format.js";
import Frame from "./Frame.jsx";
import { Icon16, layer, useLayer } from "./kit.jsx";

/** A page: its name and actions in the tool bar, its content under it. */
export function Page({ title, actions, tools, children, wide = false, ...frame }) {
  return (
    <Frame title={title} bare={!tools && !actions} tools={<><h1 className="k-no-m">{title}</h1>{tools}<span className="h-crece" />{actions}</>} {...frame}>
      <div className={`k-hoja ${wide ? "k-hoja-a" : ""}`}>{children}</div>
    </Frame>
  );
}

export function Section({ title, aside, children, className = "" }) {
  return (
    <section className={`k-bloque ${className}`}>
      {(title || aside) && <header className="k-cab">{title && <h2>{title}</h2>}{aside}</header>}
      {children}
    </section>
  );
}

export function Empty({ text, action }) {
  return <div className="h-vacio"><b>{text}</b>{action}</div>;
}

export function Field({ label, help, children, className = "" }) {
  return (
    <label className={`k-campo ${className}`}>
      <span className="k-et">{label}</span>
      {children}
      {help && <span className="h-sub">{help}</span>}
    </label>
  );
}

/** Label on the left, control on the right: one line of a record. */
export function Datum({ label, children, as: Tag = "label", tall }) {
  return <Tag className={`h-dato ${tall ? "k-alto" : ""}`}><span>{label}</span>{children}</Tag>;
}

export function MonthPicker({ value, onChange }) {
  const input = useRef(null);
  return (
    <div className="k-mes">
      <button type="button" className="h-btn h-btn-0 h-btn-i" aria-label="Mes anterior" onClick={() => onChange(addMonths(value, -1))}><Icon16 n="atras" /></button>
      <label className="h-btn h-btn-0" onClick={() => { try { input.current?.showPicker?.(); } catch { input.current?.focus(); } }}>
        <span>{monthLabel(value)}</span>
        <input ref={input} type="month" value={value} aria-label="Mes" onChange={(e) => e.target.value && onChange(e.target.value)} />
      </label>
      <button type="button" className="h-btn h-btn-0 h-btn-i" aria-label="Mes siguiente" onClick={() => onChange(addMonths(value, 1))}><Icon16 n="sigue" /></button>
    </div>
  );
}

export function Toast({ message, onClose, onUndo }) {
  useEffect(() => {
    if (!message) return undefined;
    const t = setTimeout(onClose, message.kind === "error" ? 9000 : 5000);
    return () => clearTimeout(t);
  }, [message, onClose]);
  if (!message) return null;
  return (
    <div className={`k-toasts h-toast h-suelto ${message.kind === "error" ? "k-toast-x" : ""}`} role={message.kind === "error" ? "alert" : "status"}>
      <span className="wrap-anywhere">{message.text}</span>
      {message.undo && <button type="button" className="h-btn h-btn-0 h-btn-s" onClick={onUndo}>Deshacer</button>}
      <button type="button" className="h-btn h-btn-0 h-btn-s" onClick={onClose} aria-label="Cerrar aviso">Cerrar</button>
    </div>
  );
}

function Dialog({ title, onClose, children, wide }) {
  const ref = useRef(null);
  useLayer(ref, onClose);
  return layer(<>
    <div className="h-velo" onPointerDown={onClose} />
    <div ref={ref} className={`h-dialogo h-suelto k-dialogo ${wide ? "k-dialogo-a" : ""}`} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined}>
      {title && <h2>{title}</h2>}
      {children}
    </div>
  </>);
}
/** A floating window over the page; focus goes in and comes back. */
export function Modal({ open = true, ...rest }) { return open ? <Dialog {...rest} /> : null; }

export function ConfirmDialog({ open, title, text, confirmLabel = "Borrar", onConfirm, onCancel }) {
  return (
    <Modal open={open} title={title} onClose={onCancel}>
      <p className="k-t2">{text}</p>
      <div className="h-pie">
        <button type="button" className="h-btn" onClick={onCancel}>Cancelar</button>
        <button type="button" className="h-btn h-btn-x" data-first onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </Modal>
  );
}

/** Run an async action and surface errors to the notice. */
export function useAction(notify) {
  const [busy, setBusy] = useState(false);
  const run = async (fn, okText) => {
    setBusy(true);
    try {
      const out = await fn();
      if (okText) notify({ kind: "ok", text: okText });
      return out;
    } catch (error) {
      notify({ kind: "error", text: error.message });
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return [run, busy];
}
