// Requests for the planning and document tools used inside Ledger.
export async function productRequest(url, method = "GET", body) {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || `HTTP ${response.status}`), { status: response.status });
  return result;
}

export const isEnglish = () => document.documentElement.lang.toLowerCase().startsWith("en");
