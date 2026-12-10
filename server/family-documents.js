import { createHash } from "node:crypto";
import { z } from "zod";
import { getEntry } from "./entries.js";
import { familyApi, txRef } from "./family.js";
import { fail, RO, tool } from "./agent-helpers.js";
import { parse } from "./hoard-commons/fam-open.js";
import { knowRecall, knowRelate } from "./hoard-commons/fam-services.js";

const searchInput = z.object({ query: z.string().trim().min(1) });
const linkInput = z.object({ tx_id: z.string(), doc_ref: z.string().trim() });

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

export async function publishMovementDocument(input) {
  const { tx_id, doc_ref } = linkInput.parse(input);
  const entry = getEntry(tx_id);
  const document = entry?.docs.find((doc) => doc.ref === doc_ref);
  const target = parse(document?.ref);
  if (!target?.id) fail("Linked document not found.", { status: 404 });
  const movement = txRef(tx_id);
  const relation = "purchase";
  const key = createHash("sha256").update(JSON.stringify([movement, target.uri, relation])).digest("hex");
  const [link, memory] = await Promise.allSettled([
    familyApi().refsLink(movement, target.uri, relation, { timeoutMs: 4000 }),
    knowRelate(movement, target.uri, relation, { idempotencyKey: key, timeoutS: 4.5 }),
  ]);
  const saved = memory.status === "fulfilled" ? memory.value : null;
  return { linked: link.status === "fulfilled" && link.value?.ok === true,
    memory: saved?.ok ? "published" : saved?.queued ? "queued" : "unavailable",
    movement, document: target.uri };
}

export const FAMILY_DOCUMENT_PUBLISH = tool("publish_movement_document",
  "Publish the addresses of an entry and its attached supporting document as a family backlink and central-memory relation.",
  linkInput, { idempotentHint: true, openWorldHint: true }, publishMovementDocument);

export const FAMILY_DOCUMENT_SEARCH = tool("find_family_documents",
  "Search central memory for documents by words the user supplies. Returns family addresses and titles for attaching to a movement.",
  searchInput, RO, searchFamilyDocuments);
