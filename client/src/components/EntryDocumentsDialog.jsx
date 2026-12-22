import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { formatCents } from "../format.js";
import { useCopilotContext } from "../copilot-hooks.js";
import { rebaseForm } from "../copilot-context.js";
import { Field } from "./ui.jsx";
import FamilyDocumentSearch from "./FamilyDocumentSearch.jsx";
import PublishDocumentLink from "./PublishDocumentLink.jsx";

export default function EntryDocumentsDialog({ entry, currency, onClose, onSaved }) {
  const dialog = useRef(null), alive = useRef(false), version = useRef(0), currentRef = useRef("");
  const [docs, setDocs] = useState(entry.docs || []);
  const [ref, setRef] = useState("");
  const [label, setLabel] = useState("");
  const [fixedRef, setFixedRef] = useState(null);
  const [baseline, setBaseline] = useState({ ref: "", label: "" });
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(null);
  currentRef.current = ref;
  const savedKey = JSON.stringify(entry.docs || []);
  const dirty = ref !== baseline.ref || label !== baseline.label;
  useEffect(() => {
    alive.current = true; dialog.current?.showModal();
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    const next = entry.docs || [];
    setDocs(next);
    const selected = fixedRef && next.find(doc => doc.ref === fixedRef);
    if (selected) {
      const nextBase = { ref: selected.ref, label: selected.label || "" };
      const rebased = rebaseForm(baseline, nextBase, { ref, label });
      setRef(rebased.ref); setLabel(rebased.label); setBaseline(nextBase);
    }
    // A native refresh follows untouched fields without resetting later typed drafts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  useCopilotContext(() => ({ editors: [{ kind: "entry-document", object_id: entry.id, dirty,
    fields: { doc_ref: ref, label, fixed_ref: fixedRef, saved_docs: docs } }] }));

  const edit = () => { version.current++; setMessage(null); };
  const choose = (doc) => {
    currentRef.current = doc?.ref || "";
    edit(); setFixedRef(doc?.ref || null); setRef(doc?.ref || ""); setLabel(doc?.label || "");
    setBaseline({ ref: doc?.ref || "", label: doc?.label || "" });
  };
  const save = async (event) => {
    event.preventDefault();
    if (!ref.trim() || busy) return;
    const ticket = version.current;
    setBusy(true); setMessage(null);
    try {
      const result = await api.entries.addDoc(entry.id, ref, label);
      // Rebase against what was saved, including a later edit back to the old value.
      if (alive.current && currentRef.current.trim() === result.doc.ref) {
        setBaseline({ ref: result.doc.ref, label: result.doc.label });
      }
      // A committed write still refreshes the current listing when this dialog was closed.
      onSaved(result);
      if (!alive.current) return;
      setDocs(result.docs);
      const sameDraft = ticket === version.current;
      if (sameDraft) {
        setRef(result.doc.ref); setLabel(result.doc.label); setFixedRef(result.doc.ref);
        setBaseline({ ref: result.doc.ref, label: result.doc.label });
      }
      setMessage({ text: result.already ? "Ya estaba unido. Nombre guardado." : "Papel unido." });
    } catch (error) {
      if (alive.current) setMessage({ error: true, text: error.message });
    } finally { if (alive.current) setBusy(false); }
  };

  const linkCandidate = async ({ uri, title }) => {
    setBusy(true);
    try {
      const result = await api.entries.addDoc(entry.id, uri, title);
      onSaved(result);
      if (alive.current) setDocs(result.docs);
      return result;
    } finally { if (alive.current) setBusy(false); }
  };

  return <dialog ref={dialog} className="m-auto max-h-[calc(100dvh-32px)] overflow-y-auto" onClose={onClose} aria-labelledby="entry-documents-title">
    <h2 id="entry-documents-title" className="font-semibold">Papeles de este movimiento</h2>
    <p className="k-t2"><span translate="no">{entry.counterparty || "Sin concepto"}</span>, <span className="num">{formatCents(entry.amount_cents, currency)}</span></p>
    {docs.length ? <ul className="my-2 space-y-3" aria-label="Papeles">
      {docs.map(doc => <li key={doc.ref}>
        <div className="break-words">{doc.label || "Sin nombre"}</div>
        <div className="h-sub [overflow-wrap:anywhere]">{doc.ref}</div>
        <div className="mt-1 flex flex-wrap gap-2">
          <button type="button" className="h-btn" onClick={() => choose(doc)} aria-label={`Cambiar el nombre de ${doc.label || doc.ref}`}>Cambiar el nombre</button>
          <PublishDocumentLink entryId={entry.id} address={doc.ref} />
        </div>
      </li>)}
    </ul> : null}
    <FamilyDocumentSearch docs={docs} disabled={busy} onLink={linkCandidate} />
    <form onSubmit={save} className="mt-4 space-y-3">
      <Field label="Dirección del papel">
        <input className="h-campo min-w-0" value={ref} readOnly={fixedRef !== null} maxLength={400} required autoFocus
          placeholder="hoard://kafka/document/id" onChange={event => { edit(); currentRef.current = event.target.value; setRef(event.target.value); }} />
      </Field>
      <Field label="Nombre">
        <input className="h-campo min-w-0" value={label} maxLength={160} onChange={event => { edit(); setLabel(event.target.value); }} />
      </Field>
      {message && <p className={message.error ? "h-error" : "k-t2"} role={message.error ? "alert" : "status"}>{message.text}</p>}
      <div className="h-pie">
        <button type="button" className="h-btn" onClick={() => choose(null)}>Otro papel</button>
        <button type="button" className="h-btn" onClick={() => dialog.current?.close()}>Cerrar</button>
        <button type="submit" className="h-btn h-btn-1" disabled={busy || !ref.trim() || !dirty}>{busy ? "Guardando" : "Unir"}</button>
      </div>
    </form>
  </dialog>;
}
