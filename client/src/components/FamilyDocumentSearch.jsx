import React, { useState } from "react";
import { isEnglish, productRequest } from "../product-api.js";
import { Field } from "./ui.jsx";

export default function FamilyDocumentSearch({ docs = [], disabled, onLink, onSelect }) {
  const en = isEnglish();
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState(null);
  const [searching, setSearching] = useState(false);
  const [attaching, setAttaching] = useState(null);
  const [error, setError] = useState(null);
  const [linked, setLinked] = useState("");
  const selecting = Boolean(onSelect);
  const search = async (event) => {
    event.preventDefault();
    setAnswer(null);
    setError(null);
    setLinked("");
    setSearching(true);
    try { setAnswer(await productRequest("/api/family/documents/search", "POST", { query })); }
    catch { setError("search"); }
    finally { setSearching(false); }
  };
  const link = async (doc) => {
    setAttaching(doc.uri);
    setError(null);
    setLinked("");
    try {
      await (onSelect || onLink)(doc);
      if (!selecting) setLinked(doc.title || doc.uri);
    }
    catch { setError("link"); }
    finally { setAttaching(null); }
  };
  return <section className="mt-4 space-y-3">
    <h3 className="text-[14px] font-semibold">{en ? "Find a supporting document" : "Buscar un justificante"}</h3>
    <form className="flex flex-wrap items-end gap-2" onSubmit={search}>
      <Field className="min-w-0 flex-1" label={en ? "Search central memory" : "Buscar en la memoria central"}>
        <input className="field" type="search" value={query} onChange={(event) => setQuery(event.target.value)} required disabled={searching} />
      </Field>
      <button className="btn" disabled={searching || !query.trim()}>{en ? "Search" : "Buscar"}</button>
    </form>
    {searching && <p className="help" role="status">{en ? "Looking in the other apps…" : "Buscando en las otras aplicaciones…"}</p>}
    {error === "search" && <p className="expense" role="alert">{en ? "The central memory could not answer. Search again to retry." : "La memoria central no ha podido contestar. Vuelve a buscar para reintentar."}</p>}
    {error === "link" && <p className="expense" role="alert">{en ? "Could not link the document. Try again." : "No se pudo vincular el justificante. Vuelve a intentarlo."}</p>}
    {linked && <p className="help break-words" role="status">{en ? "Linked" : "Vinculado"} · {linked}</p>}
    {answer?.cached && <p className="help" role="status">{en ? "Showing results from an earlier search." : "Se muestran los resultados de una búsqueda anterior."}</p>}
    {answer && (answer.items.length ? <ul>
      {answer.items.map((doc) => {
        const exists = docs.some((saved) => saved.ref === doc.uri);
        return <li className="flex items-start justify-between gap-2 border-b py-2 text-[13px]" style={{ borderColor: "var(--line)" }} key={doc.uri}>
          <div className="min-w-0 [overflow-wrap:anywhere]"><div>{doc.title || (en ? "Untitled document" : "Documento sin título")}</div><div className="help">{doc.app}</div></div>
          <button type="button" className="btn btn-sm shrink-0" disabled={Boolean(attaching) || disabled || exists} onClick={() => link(doc)}>
            {selecting ? (en ? "Use document" : "Usar justificante")
              : exists ? (en ? "Linked" : "Vinculado") : attaching === doc.uri ? (en ? "Linking…" : "Vinculando…") : (en ? "Link" : "Vincular")}
          </button>
        </li>;
      })}
    </ul> : <p className="help" role="status">{en ? "No supporting documents found." : "No se han encontrado justificantes."}</p>)}
  </section>;
}
