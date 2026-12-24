import { Fragment, jsx, jsxs } from "./jsx-runtime.js";

export { Fragment };
export const jsxDEV = (type, props, key, many) => (many ? jsxs : jsx)(type, props, key);
