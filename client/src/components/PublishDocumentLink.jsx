import React, { useState } from "react";
import { isEnglish, productRequest } from "../product-api.js";

export default function PublishDocumentLink({ entryId, address }) {
  const en = isEnglish();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(false);
  const publish = async () => {
    setBusy(true);
    setError(false);
    try {
      setResult(await productRequest(`/api/entries/${encodeURIComponent(entryId)}/docs/publish`, "POST", { doc_ref: address }));
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  const done = result?.linked && result.memory === "published";
  return <>
    <button className="btn btn-sm" type="button" disabled={busy || done} onClick={publish}>
      {busy ? (en ? "Publishing…" : "Publicando…") : done ? (en ? "Published" : "Publicado") : (en ? "Publish link" : "Publicar vínculo")}
    </button>
    {result && <p className="help" role="status">
      {result.linked ? (en ? "Backlink published." : "Enlace de vuelta publicado.") : (en ? "The family hub could not publish the backlink." : "El Hub no ha podido publicar el enlace de vuelta.")}
      {" "}
      {result.memory === "published" ? (en ? "Saved to central memory." : "Guardado en la memoria central.") :
        result.memory === "queued" ? (en ? "Central memory publication queued." : "Publicación en memoria central pendiente.") :
          (en ? "Central memory could not save the link." : "La memoria central no ha podido guardar el vínculo.")}
    </p>}
    {error && <p className="expense" role="alert">{en ? "Could not publish the link. Try again." : "No se pudo publicar el vínculo. Vuelve a intentarlo."}</p>}
  </>;
}
