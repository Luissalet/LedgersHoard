import React, { useEffect } from "react";

// «Related across the family»: the shared <hoard-related> element, served by this app's own server
// (/api/family/related.js). The server builds the question from the stored movement (the words of its concept, never
// an amount, a balance or an account), so the page sends nothing but the movement's address; the scope is fixed by the
// server too. A runtime URL kept out of the bundler's reach (it is served by the app, not built).
const ELEMENT_SRC = ["", "api", "family", "related.js"].join("/");
let loading = null;
export function loadRelatedElement() {
  if (!loading) loading = import(/* @vite-ignore */ ELEMENT_SRC).catch(() => { loading = null; });
  return loading;
}

export default function FamilyRelated({ txId }) {
  useEffect(() => { loadRelatedElement(); }, []);
  return <hoard-related uri={`hoard://ledger/tx/${encodeURIComponent(txId)}`} lang="es" limit="6" />;
}