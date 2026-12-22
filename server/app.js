// Builds the Express app. server/index.js boots it; tests call createApp()
// with a temporary data directory and listen on a free port.
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { init as initDb } from "./db.js";
import { seedCategories } from "./categories.js";
import { installRoutes } from "./routes.js";
import { installMailRoutes } from "./mail-routes.js";
import { installReceivableRoutes } from "./receivable-routes.js";
import { createMailScheduler } from "./mail-scheduler.js";
import { TOOLS, AGENT_INSTRUCTIONS, LINK_HEALTH } from "./agent-tools.js";
import { installFamilyRoutes } from "./family-routes.js";
import { installSavingsRoutes } from "./savings-goals.js";
import { compareStatement } from "./balance-check.js";
import { installStatementClosingRoutes } from "./statement-closings.js";
import { installChargeRoutes } from "./charges.js";
import { installPurchaseRoutes } from "./purchase-reconciliation.js";
import { installDatasetRoutes } from "./movement-dataset.js";
import { installCategoryRuleRoutes } from "./category-rule-tools.js";
import { linkPaymentDocument, publishMovementDocument, searchFamilyDocuments } from "./family-documents.js";
import { installTxRelated } from "./related.js";
import { installFamilyMaterials } from "./family-materials.js";
import { agendaItems, changeAgenda, upcomingFinances } from "./agenda.js";
import { mailSource } from "./mail-source.js";
import { PAYMENT_SUBJECT_TERMS } from "./mail-engine.js";
import { installCashRoutes, shortfallItems } from "./cash.js";
import { installKnownRoutes } from "./known.js";
import { installUndoRoutes, undoable } from "./undo.js";
import { createLedgerProposals } from "./family-proposals.js";
import { installProposals } from "./hoard-commons/fam-proposals.js";
import { budgetWatch, startAlertLoop } from "./alerts.js";
import * as family from "./hoard-link.js";
import { z } from "zod";
import { createGuard, makeAgentRoutes, installSpa, installErrorHandlers } from "./hoard-commons/express.js";
import { readOrCreateToken, resolveDataDir as commonDataDir } from "./hoard-commons/server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { version } = require("../package.json");

export const ROOT = path.join(__dirname, "..");

export function resolveDataDir(env = process.env) {
  return commonDataDir("LEDGER", ROOT, env);
}

export function createApp({ dataDir, dataDirConfigured = false, serveStatic = true, allowedHosts = process.env.LEDGER_ALLOWED_HOSTS, startScheduler = false, startAlerts = startScheduler } = {}) {
  initDb(dataDir);
  seedCategories();
  // the token is stable across restarts, so an MCP bridge started earlier keeps working
  const token = readOrCreateToken(path.join(dataDir, "mcp-token"));
  // Hoard Link 0.4: this app on the family bus (agent.call events, calls to
  // siblings through the hub, the hoard_link block in /api/health).
  family.configure({ app: "ledger", dataDir });

  const app = express();
  app.disable("x-powered-by");
  app.use(createGuard({ allowedHosts }));
  app.use(express.json({ limit: "10mb" }));
  // Match the same route as the tool handler, including the aliases Express accepts.
  app.post("/api/agent/call", (req, res, next) => {
    if (req.body?.name === LINK_HEALTH) res.locals.passiveLinkProbe = true;
    next();
  });
  app.use(undoable());
  const watchBudget = budgetWatch();
  app.use((req, res, next) => {
    if (res.locals.passiveLinkProbe) return next();
    return watchBudget(req, res, next);
  });
  installUndoRoutes(app);
  installRoutes(app, { version, dataDirConfigured });
  installMailRoutes(app);
  installReceivableRoutes(app);
  installFamilyRoutes(app);
  installSavingsRoutes(app);
  installCashRoutes(app);
  installKnownRoutes(app);
  installPurchaseRoutes(app);
  installChargeRoutes(app);
  installStatementClosingRoutes(app);
  installDatasetRoutes(app);
  installCategoryRuleRoutes(app);
  app.post("/api/accounts/compare-statement", (req, res) => res.json(compareStatement(req.body)));
  // «Related across the family» on one movement and family links: the question is built here from the concept's words only.
  installTxRelated(app);
  installFamilyMaterials(app);
  app.post("/api/family/documents/link-payment", (req, res) => res.json(linkPaymentDocument(req.body)));
  app.post("/api/family/documents/search", async (req, res, next) => {
    try { res.json(await searchFamilyDocuments(req.body)); } catch (error) { next(error); }
  });
  app.post("/api/entries/:id/docs/publish", async (req, res, next) => {
    try { res.json(await publishMovementDocument({ tx_id: req.params.id, doc_ref: req.body?.doc_ref })); }
    catch (error) { next(error); }
  });
  const proposals = createLedgerProposals(TOOLS);
  installProposals(app, proposals);
  makeAgentRoutes({ app: "ledger", tools: TOOLS, z, token, instructions: AGENT_INSTRUCTIONS, proposals, recordCall(name, ...details) {
    if (name !== LINK_HEALTH) family.recordCall(name, ...details);
  } }).install(app);
  // the family agenda (the hub's Today view and calendar), answered with this app's own token; before the catch-alls below
  app.get("/api/agenda/upcoming", (req, res) => res.json(upcomingFinances(req.query)));
  family.installAgenda(app, async (from, to, sphere) => [...agendaItems(from, to, sphere), ...(await shortfallItems(from, to))], { change: changeAgenda });
  const DIST = path.join(ROOT, "dist");
  if (serveStatic) installSpa(app, DIST, { express }); // also answers a JSON 404 for unknown /api routes
  else app.all(/^\/api(\/.*)?$/, (req, res) => res.status(404).json({ error: "Not found.", code: "not_found" }));
  installErrorHandlers(app);
  // The mail scan runs in this process (first scan 30 s after start); tests leave it off.
  const scheduler = createMailScheduler();
  if (startScheduler) {
    scheduler.start();
    Promise.resolve(mailSource().registerInterest?.(PAYMENT_SUBJECT_TERMS, { force: true })).catch(() => {}); // tell the hub's mail gateway what Ledger reads
  }
  // renewal reminders, trial ends and budgets: an hourly check, also when the mail reading is off
  if (startAlerts) startAlertLoop();
  return { app, token, version, scheduler, proposals };
}
