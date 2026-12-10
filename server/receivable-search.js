import { fold } from "./hoard-commons/text.js";

export function filterReceivables(invoices, { status = "", q = "" } = {}) {
  const needle = fold(String(q || "").trim());
  return invoices.filter((invoice) => {
    if (status && invoice.status !== status) return false;
    if (!needle) return true;
    const { client, concept, reference, email, notes } = invoice;
    return fold(`${client} ${concept} ${reference} ${email} ${notes}`).includes(needle);
  });
}
