import { createHash } from "node:crypto";
import { z } from "zod";
import { parse } from "./hoard-commons/fam-open.js";

export const refField = z.object({
  uri: z.string().refine((value) => Boolean(parse(value)?.id), "Use a family address with a record ID."),
  revision: z.string().min(1),
  locator: z.string().optional(),
});

export const deliveryEnvelope = z.object({
  v: z.literal(1),
  request_id: z.string().min(1),
  flow_id: z.string().min(1),
  origin: refField,
  scope: z.object({ sphere: z.string(), project: z.string().optional(), world: z.string().optional() }),
  project: refField,
});

export const digest = (value) => createHash("sha256").update(JSON.stringify(value, (_key, item) =>
  item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)).digest("hex");
