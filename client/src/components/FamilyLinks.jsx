import React, { useEffect, useRef } from "react";
import { familyLanguage } from "./FamilyArrival.jsx";

// «Family links»: every hoard://app/type/id written in the text under this box becomes a link «app · title» that
// opens the exact place in the app that owns it. The script is the shared one, served by this app's own server
// (/api/family/uri-links.js); the server relays the opening to the hub with the app's token.
// Callers give the box a `key` that changes with its text, so React never updates a text node the script has split.
const SCRIPT_SRC = ["", "api", "family", "uri-links.js"].join("/");
let loading = null;
export function loadFamilyLinks() {
  if (!loading) loading = import(/* @vite-ignore */ SCRIPT_SRC).catch(() => { loading = null; return null; });
  return loading;
}

export const hasFamilyUri = (text) => String(text || "").includes("hoard://");

export default function FamilyLinks({ as: Tag = "div", children, ...rest }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!hasFamilyUri(children) && !ref.current?.querySelector("a[href^=\x27hoard://\x27]")) return;
    let handle = null;
    let gone = false;
    loadFamilyLinks().then((mod) => {
      if (gone || !ref.current || !mod || typeof mod.enhance !== "function") return;
      handle = mod.enhance(ref.current, { lang: familyLanguage() });
    });
    return () => { gone = true; handle?.disconnect?.(); };
  }, []);
  return <Tag ref={ref} {...rest}>{children}</Tag>;
}
export function FamilyAnchor({ uri, children, ...rest }) {
  return <FamilyLinks as="span" key={uri}><a href={uri} {...rest}>{children}</a></FamilyLinks>;
}
