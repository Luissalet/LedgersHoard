// Thin fetch wrapper. Every error surfaces as an Error with the server message.
let step = null;       // the last change this window wrote: { id, at }
let group = "";
/** The number of the change just made, once: whoever tells the user offers to undo it. */
export function takeStep() {
  const mine = step && Date.now() - step.at < 4000 ? step.id : null;
  step = null;
  return mine;
}
/** Everything `fn` writes is undone in one go. */
export async function together(fn) {
  group = crypto.randomUUID?.() || String(Math.random());
  try { return await fn(); } finally { group = ""; }
}

export function noteStep(response) {
  const written = Number(response.headers?.get?.("X-Ledger-Step"));
  if (written) step = { id: written, at: Date.now() };
}

async function request(method, url, body, headers = {}) {
  const response = await fetch(url, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(group ? { "X-Ledger-Group": group } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  noteStep(response);
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok) throw Object.assign(new Error(data?.error || `Error ${response.status}`), { status: response.status });
  return data;
}

const qs = (params) => {
  const clean = Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return clean.length ? `?${new URLSearchParams(clean)}` : "";
};

export const api = {
  paymentLookup: (criteria) => request("GET", `/api/tx/find${qs(criteria)}`),
  undo: (id) => request("POST", "/api/undo", { step: id }),
  state: () => request("GET", "/api/state"),
  settings: (patch) => request("PUT", "/api/settings", patch),
  accounts: {
    balances: (at) => request("GET", `/api/accounts/balances${qs({ at })}`),
    create: (data) => request("POST", "/api/accounts", data),
    update: (id, data) => request("PATCH", `/api/accounts/${id}`, data),
    remove: (id) => request("DELETE", `/api/accounts/${id}`),
  },
  categories: {
    create: (data) => request("POST", "/api/categories", data),
    update: (id, data) => request("PATCH", `/api/categories/${id}`, data),
    remove: (id) => request("DELETE", `/api/categories/${id}`),
  },
  categoryRules: {
    list: () => request("GET", "/api/category-rules"),
    create: (data) => request("POST", "/api/category-rules", data),
    update: (id, data) => request("PATCH", `/api/category-rules/${id}`, data),
    remove: (id) => request("DELETE", `/api/category-rules/${id}`),
    apply: (data) => request("POST", "/api/category-rules/apply", data || {}),
    suggest: (data) => request("POST", "/api/category-rules/suggest", data || {}),
  },
  entries: {
    list: (filter) => request("GET", `/api/entries${qs(filter)}`),
    tags: () => request("GET", "/api/tags"),
    create: (data) => request("POST", "/api/entries", data),
    update: (id, data) => request("PATCH", `/api/entries/${id}`, data),
    remove: (id) => request("DELETE", `/api/entries/${id}`),
    get: (id) => request("GET", `/api/entries/${encodeURIComponent(id)}`),
    docLink: (ref) => request("GET", `/api/doc-link${qs({ ref })}`),
    addDoc: (id, doc_ref, label) => request("POST", `/api/entries/${id}/docs`, { doc_ref, label }),
    removeDoc: (id, ref) => request("DELETE", `/api/entries/${id}/docs${qs({ ref })}`),
    splits: (id) => request("GET", `/api/entries/${id}/splits`),
    removeSplit: (id, person) => request("DELETE", `/api/entries/${id}/splits${qs({ person })}`),
  },
  splits: {
    add: (data) => request("POST", "/api/splits", data),
    balance: (person) => request("GET", `/api/splits/balance${qs({ person })}`),
    settle: (data) => request("POST", "/api/splits/settle", data),
  },
  forecastMonth: (month) => request("GET", `/api/forecast/month${qs({ month })}`),
  transfer: (data) => request("POST", "/api/transfers", data),
  summary: (month) => request("GET", `/api/summary${qs({ month })}`),
  months: (from, to) => request("GET", `/api/reports/months${qs({ from, to })}`),
  compare: (month) => request("GET", `/api/reports/compare${qs({ month })}`),
  alerts: {
    settings: () => request("GET", "/api/alerts/settings"),
    save: (patch) => request("PUT", "/api/alerts/settings", patch),
  },
  year: (year) => request("GET", `/api/reports/year${qs({ year })}`),
  recurring: (to, months = 18) => request("GET", `/api/reports/recurring${qs({ to, months })}`),
  anomalies: (to, months = 12, recent_days = 45) => request("GET", `/api/reports/anomalies${qs({ to, months, recent_days })}`),
  forecast: (scenario_id, from, months = 6) => request("GET", `/api/forecast${qs({ scenario_id, from, months })}`),
  compareForecasts: (scenario_id, comparison_id, from, months = 6) => request("GET", `/api/forecast/compare${qs({ scenario_id, comparison_id, from, months })}`),
  money: { say: (data) => request("POST", "/api/money/say", data) },
  cash: {
    line: (options) => request("GET", `/api/cash${qs(options)}`),
    settings: () => request("GET", "/api/cash/settings"),
    save: (patch) => request("PUT", "/api/cash/settings", patch),
    closePaper: (data) => request("POST", "/api/cash/papers/close", data),
  },
  scenarios: {
    list: () => request("GET", "/api/scenarios"),
    get: (id) => request("GET", `/api/scenarios/${encodeURIComponent(id)}`),
    create: (data) => request("POST", "/api/scenarios", data),
    update: (id, data) => request("PATCH", `/api/scenarios/${id}`, data),
    remove: (id) => request("DELETE", `/api/scenarios/${id}`),
    addLine: (id, data) => request("POST", `/api/scenarios/${id}/lines`, data),
    updateLine: (id, lineId, data) => request("PATCH", `/api/scenarios/${id}/lines/${lineId}`, data),
    removeLine: (id, lineId) => request("DELETE", `/api/scenarios/${id}/lines/${lineId}`),
  },
  imports: {
    list: () => request("GET", "/api/imports"),
    get: (id, offset) => request("GET", `/api/imports/${encodeURIComponent(id)}${qs({ offset })}`),
    preview: (data) => request("POST", "/api/imports/preview", data),
    commit: (data) => request("POST", "/api/imports/commit", data),
  },
  mail: {
    status: (opts) => request("GET", `/api/mail/status${qs({ source: opts?.source ? "1" : "", refresh: opts?.refresh ? "1" : "" })}`),
    settings: () => request("GET", "/api/mail/settings"),
    saveSettings: (patch) => request("PUT", "/api/mail/settings", patch),
    scan: (data) => request("POST", "/api/mail/scan", data || {}),
    review: () => request("GET", "/api/mail/review"),
    bills: () => request("GET", "/api/mail/bills"),
    recorded: (month) => request("GET", `/api/mail/recorded${qs({ month })}`),
    spending: (month) => request("GET", `/api/mail/spending${qs({ month })}`),
    messages: (filter) => request("GET", `/api/mail/messages${qs(filter)}`),
    runs: () => request("GET", "/api/mail/runs"),
    notifications: (limit = 30) => request("GET", `/api/mail/notifications${qs({ limit })}`),
    accept: (data) => request("POST", "/api/mail/accept", data),
    ignore: (message_id) => request("POST", "/api/mail/ignore", { message_id }),
    undo: (message_id) => request("POST", "/api/mail/undo", { message_id, confirm: true }),
    paste: (data) => request("POST", "/api/mail/paste", data),
    reset: (data) => request("POST", "/api/mail/reset", { confirm: true, ...(data || {}) }),
  },
  subscriptions: {
    list: (days = 30) => request("GET", `/api/subscriptions${qs({ days })}`),
    create: (data) => request("POST", "/api/subscriptions", data),
    update: (id, data) => request("PATCH", `/api/subscriptions/${id}`, data),
    remove: (id) => request("DELETE", `/api/subscriptions/${id}`),
    detect: () => request("POST", "/api/subscriptions/detect", {}),
  },
  receivables: {
    list: (filter) => request("GET", `/api/receivables${qs(filter)}`),
    get: (id) => request("GET", `/api/receivables/${encodeURIComponent(id)}`),
    create: (data) => request("POST", "/api/receivables", data),
    update: (id, data) => request("PATCH", `/api/receivables/${encodeURIComponent(id)}`, data),
    remove: (id) => request("DELETE", `/api/receivables/${encodeURIComponent(id)}`),
    pause: (id, paused = true) => request("POST", `/api/receivables/${encodeURIComponent(id)}/pause`, { paused }),
    paid: (id, data) => request("POST", `/api/receivables/${encodeURIComponent(id)}/paid`, data || {}),
    paymentCandidates: (id, q) => request("GET", `/api/receivables/${encodeURIComponent(id)}/payment-candidates${qs({ q })}`),
    candidatesForIncome: (id, q) => request("GET", `/api/entries/${encodeURIComponent(id)}/receivable-candidates${qs({ q })}`),
    recordPayment: (id, entry_id, amount, language) => request("POST", `/api/receivables/${encodeURIComponent(id)}/payments`, { entry_id, amount },
      { "Accept-Language": language }),
    unlinkPayment: (id, paymentId, language) => request("DELETE", `/api/receivables/${encodeURIComponent(id)}/payments/${encodeURIComponent(paymentId)}`,
      undefined, { "Accept-Language": language }),
    check: (data) => request("POST", "/api/receivables/check", data || {}),
    sweep: () => request("POST", "/api/receivables/sweep", {}),
    drafts: () => request("GET", "/api/receivables/drafts"),
    proposals: () => request("GET", "/api/receivables/proposals"),
    editNotice: (id, data) => request("PATCH", `/api/receivables/notices/${encodeURIComponent(id)}`, data),
    sendNotice: (id) => request("POST", `/api/receivables/notices/${encodeURIComponent(id)}/send`, {}),
    discardNotice: (id) => request("POST", `/api/receivables/notices/${encodeURIComponent(id)}/discard`, {}),
    acceptProposal: (id) => request("POST", `/api/receivables/proposals/${encodeURIComponent(id)}/accept`, {}),
    dismissProposal: (id) => request("POST", `/api/receivables/proposals/${encodeURIComponent(id)}/dismiss`, {}),
    settings: () => request("GET", "/api/receivables/settings"),
    saveSettings: (patch) => request("PUT", "/api/receivables/settings", patch),
  },
};
