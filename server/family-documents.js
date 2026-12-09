import { z } from "zod";
import { fail, RO, tool } from "./agent-helpers.js";
import { parse } from "./hoard-commons/fam-open.js";
import { knowRecall } from "./hoard-commons/fam-services.js";

const searchInput = z.object({ query: z.string().trim().min(1) });

export async function searchFamilyDocuments(input) {
  const { query } = searchInput.parse(input);
  const answer = await knowRecall(query, {
    scope: { sphere: "personal" }, kinds: ["document"], granularity: "document", limit: 12, timeoutS: 4.5,
  });
  const hits = answer.result?.hits;
  if (!answer.ok || !Array.isArray(hits)) fail("The central memory could not answer.", { status: 503 });
  const documents = new Map();
  for (const hit of hits) {
    const ref = parse(hit?.uri);
    if (ref?.kind !== "document" || !ref.id || documents.has(ref.uri)) continue;
    documents.set(ref.uri, { uri: ref.uri, app: ref.app, title: String(hit.title || "").trim() });
  }
  return { items: [...documents.values()], cached: Boolean(answer.cached) };
}

export const FAMILY_DOCUMENT_SEARCH = tool("find_family_documents",
  "Search central memory for documents by words the user supplies. Returns family addresses and titles for attaching to a movement.",
  searchInput, RO, searchFamilyDocuments);
