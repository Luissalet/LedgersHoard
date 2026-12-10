import React, { useEffect, useRef } from "react";
import { loadFamilyLinks } from "./FamilyLinks.jsx";
import { familyLanguage } from "./FamilyArrival.jsx";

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

export default function FamilyRelated({ txId, version, privateItem }) {
  const panel = useRef(null);
  const links = useRef(null);
  useEffect(() => {
    let current = true;
    const root = panel.current;
    loadRelatedElement();
    loadFamilyLinks().then((module) => {
      if (current && module) links.current = module.enhance(root, { lang: familyLanguage(), fallback: "tab" });
    });
    return () => { current = false; links.current?.disconnect(); links.current = null; };
  }, []);
  const open = (event) => {
    if (!links.current || ![0, 1].includes(event.button)) return;
    const anchor = event.nativeEvent.composedPath().find((node) => node.tagName === "A" && node.dataset.uri);
    if (!anchor) return;
    event.preventDefault();
    event.stopPropagation();
    anchor.setAttribute("data-hoard-uri", anchor.dataset.uri);
    const uri = anchor.dataset.uri;
    if (uri.includes("#")) anchor.setAttribute("data-hoard-locator", uri.split("#").slice(1).join("#"));
    links.current.open(anchor, { tab: event.button === 1 || event.ctrlKey || event.metaKey });
  };
  const lang = familyLanguage();
  return <div ref={panel} onClickCapture={open} onAuxClickCapture={open} className="ledger-family-related" data-private={privateItem ? "" : undefined}>
    <hoard-related key={version} uri={`hoard://ledger/tx/${encodeURIComponent(txId)}`}
      lang={lang} limit="6" private-label={lang === "en" ? "Private item: the memory is not asked." : "Elemento privado: no se consulta la memoria."} />
  </div>;
}
