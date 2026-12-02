import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { bootServer, tempDir } from "./helpers.js";

test("copilot space identity stays in the ledger data directory with an external token file", async () => {
  const credentialDir = tempDir();
  const previous = process.env.HOARD_TOKEN_FILE;
  process.env.HOARD_TOKEN_FILE = path.join(credentialDir, "synthetic-token");
  const s = await bootServer({ serveStatic: true });
  try {
    const html = await fetch(s.base + "/api/copilot/launcher.js");
    assert.equal(html.status, 200);
    const stored = await fs.readFile(path.join(s.dataDir, "copilot-space-id"), "utf8").catch(() => null);
    assert.ok(stored, "identity belongs beside the database");
    await assert.rejects(fs.stat(path.join(credentialDir, "copilot-space-id")), { code: "ENOENT" });
  } finally {
    if (previous === undefined) delete process.env.HOARD_TOKEN_FILE;
    else process.env.HOARD_TOKEN_FILE = previous;
    await s.stop();
    await fs.rm(credentialDir, { recursive: true, force: true });
  }
});
