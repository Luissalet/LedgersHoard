import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { bootServer } from "./helpers.js";

test("copilot info returns local metadata while the upstream cannot finish discovery", { timeout: 15_000 }, async () => {
  let answerProbe;
  const probeReply = new Promise((resolve) => { answerProbe = resolve; });
  let startProbe;
  const probeStarted = new Promise((resolve) => { startProbe = resolve; });
  const upstream = http.createServer(async (req, res) => {
    if (req.url === "/api/hoard-copilot/capabilities") {
      startProbe("probe");
      await probeReply;
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ contract_version: "1" }));
    }
    res.end("export const panel = true;");
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const base = "http://127.0.0.1:" + upstream.address().port;
  const previous = process.env.LEDGER_FAUSTUS_URL;
  process.env.LEDGER_FAUSTUS_URL = base;
  const s = await bootServer({ serveStatic: true });
  const pendingInfo = s.call("GET", "/api/copilot/info");
  try {
    const info = await Promise.race([pendingInfo, probeStarted]);
    assert.equal(info.status, 200, "metadata must not start or wait for discovery");
    assert.equal(info.body.app_id, "ledger");
    assert.ok(info.body.data_space_id);
    const settings = fetch(new URL(info.body.settings_url, s.base), { redirect: "manual", signal: AbortSignal.timeout(6000) });
    try {
      assert.equal(await Promise.race([probeStarted, settings.then(() => null)]), "probe");
    } finally {
      answerProbe();
      const redirect = await settings;
      assert.equal(redirect.status, 302);
      assert.equal(redirect.headers.get("location"), base + "/studio/settings");
    }
  } finally {
    answerProbe();
    await pendingInfo.catch(() => {});
    await s.stop();
    await new Promise((resolve) => upstream.close(resolve));
    if (previous === undefined) delete process.env.LEDGER_FAUSTUS_URL;
    else process.env.LEDGER_FAUSTUS_URL = previous;
  }
});
