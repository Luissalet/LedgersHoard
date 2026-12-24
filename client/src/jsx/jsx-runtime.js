// The window is written in Spanish. In English every text that reaches the page goes through the dictionary here,
// so a page never asks for a translation. What carries translate="no" (names, concepts, notes) is left as written.
import { Fragment, jsx as plain, jsxs as plains } from "react/jsx-runtime";
import { english, translate } from "../i18n.js";

const ATTRIBUTES = ["title", "placeholder", "aria-label", "alt", "label"];

function say(type, props) {
  if (!english() || (typeof type !== "string" && type !== Fragment) || !props || props.translate === "no") return props;
  let out = props;
  const set = (key, value) => { if (value !== props[key]) { if (out === props) out = { ...props }; out[key] = value; } };
  if (typeof props.children === "string") set("children", translate(props.children));
  else if (Array.isArray(props.children) && props.children.some((c) => typeof c === "string")) set("children", props.children.map((c) => (typeof c === "string" ? translate(c) : c)));
  if (type !== Fragment) for (const key of ATTRIBUTES) if (typeof props[key] === "string") set(key, translate(props[key]));
  return out;
}

export { Fragment };
export const jsx = (type, props, key) => plain(type, say(type, props), key);
export const jsxs = (type, props, key) => plains(type, say(type, props), key);
