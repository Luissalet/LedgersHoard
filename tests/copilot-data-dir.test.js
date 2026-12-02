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

const legacyId = "fe0dd727-ace3-4950-aaa8-703a5e837764";
const localId = "a4314737-aa2e-4728-9923-d43aaffb94c7";

for (const [name, existingId] of [
  ["copies the legacy copilot identity when opening an existing profile", null],
  ["keeps the existing local copilot identity ahead of a legacy copy", localId],
]) {
  test(name, async (t) => {
    const credentialDir = tempDir();
    const previous = process.env.HOARD_TOKEN_FILE;
    process.env.HOARD_TOKEN_FILE = path.join(credentialDir, "synthetic-token");
    t.after(async () => {
      if (previous === undefined) delete process.env.HOARD_TOKEN_FILE;
      else process.env.HOARD_TOKEN_FILE = previous;
      await fs.rm(credentialDir, { recursive: true, force: true });
    });
    const legacy = path.join(credentialDir, "copilot-space-id");
    await fs.writeFile(legacy, legacyId + "\n");
    const s = await bootServer({ serveStatic: true });
    t.after(() => s.stop());
    const local = path.join(s.dataDir, "copilot-space-id");
    if (existingId) await fs.writeFile(local, existingId);

    const info = await s.call("GET", "/api/copilot/info");
    assert.equal(info.status, 200);
    assert.equal(info.body.data_space_id, existingId ?? legacyId);
    assert.equal((await fs.readFile(local, "utf8")).trim(), existingId ?? legacyId);
    assert.equal(await fs.readFile(legacy, "utf8"), legacyId + "\n");
  });
}
