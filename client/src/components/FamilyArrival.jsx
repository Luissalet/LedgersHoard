import React, { useEffect, useState } from "react";

export function useAddressParam(param) {
  const read = () => new URLSearchParams(location.hash.split("?")[1]).get(param) || "";
  const [value, setValue] = useState(read);
  useEffect(() => {
    const changed = () => setValue(read());
    window.addEventListener("hashchange", changed);
    changed();
    return () => window.removeEventListener("hashchange", changed);
  }, [param]);
  return value;
}

export const addressTarget = (id) => ({ id: "ledger-record-" + id, tabIndex: -1 });

export const familyLanguage = () => document.documentElement.lang.toLowerCase().startsWith("en") ? "en" : "es";

export default function FamilyArrival({ id, title, ready, list, uri }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const exists = title != null;
  const en = familyLanguage() === "en";
  useEffect(() => {
    setCopied(false);
    setCopyFailed(false);
  }, [id, uri]);
  useEffect(() => {
    if (!id || !exists) return;
    const target = document.getElementById(addressTarget(id).id);
    if (!target) return;
    target.setAttribute("data-hoard-arrived", "");
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center", inline: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    const timer = setTimeout(() => target.removeAttribute("data-hoard-arrived"), 4000);
    return () => { clearTimeout(timer); target.removeAttribute("data-hoard-arrived"); };
  }, [id, exists]);
  if (!id) return null;
  if (ready && !exists) return <div className="panel mb-4 flex flex-wrap items-center gap-3" role="status">
    <span>{en ? "This item is no longer available." : "Este elemento ya no está."}</span>
    <a className="btn btn-sm" href={list}>{en ? "Back to list" : "Volver al listado"}</a>
  </div>;
  if (!exists) return null;
  return <div className="mb-3 flex flex-wrap gap-2">
    <p className="sr-only" role="status">{en ? "Opened from the family: " : "Abierto desde la familia: "}{title}</p>
    {uri && <button className="btn btn-sm" type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(uri); setCopied(true); setCopyFailed(false); }
      catch { setCopyFailed(true); }
    }}>{en ? "Copy address" : "Copiar dirección"}</button>}
    {copied && <span className="help" role="status">{en ? "Address copied." : "Dirección copiada."}</span>}
    {copyFailed && <input className="field field-sm min-w-0" aria-label={en ? "Address" : "Dirección"} readOnly value={uri} onFocus={(event) => event.target.select()} />}
    <a className="btn btn-sm" href={list}>{en ? "Back to list" : "Volver al listado"}</a>
  </div>;
}
