import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import { createMailSource, HELPER } from "../server/mail-source.js";
import { configure, spawnHelperRunner } from "../server/hoard-link.js";
import { tempFaustusDir } from "./mail-helpers.js";

/** A Faustus folder with the mail module marker and a venv python of the given kind. */
function fakeFaustus(dir, { python = "venv/bin/python" } = {}) {
  fs.mkdirSync(path.join(dir, "mcp_servers"), { recursive: true });
  fs.writeFileSync(path.join(dir, "mcp_servers", "email_server.py"), "# stub\n");
  if (python) {
    fs.mkdirSync(path.dirname(path.join(dir, python)), { recursive: true });
    fs.writeFileSync(path.join(dir, python), "stub\n");
  }
  return dir;
}

const settingsOf = (values = {}) => (key, fallback) => (key in values ? values[key] : fallback);
const NO_HUB = { mailAvailable: async () => false };
const INSTALLED_HUB = "https://installed-mail.example.test";
const TEST_HUB = "https://isolated-mail.example.test";
const noDiscovery = { searchParents: false, commonPaths: [] };

function installedMail(t, dataDir, tokenFile = path.join(dataDir, "mcp-token")) {
  const declarations = { HOARD_MAIL_REAL_HUB_URLS: INSTALLED_HUB, HOARD_MAIL_REAL_DATA_DIRS: dataDir };
  for (const [key, value] of Object.entries(declarations)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  configure({ app: "ledger", dataDir, tokenFile, hub: INSTALLED_HUB });
  t.after(() => configure({ hub: TEST_HUB }));
}

/** A spawn stand-in: records how it was called, answers with `stdout` on close. */
function fakeSpawn(stdout, { calls = [], code = 0 } = {}) {
  return (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { end(data) { calls.push({ command, args, options, input: String(data) }); setImmediate(() => { child.stdout.emit("data", Buffer.from(stdout)); child.emit("close", code); }); } });
    child.kill = () => {};
    return child;
  };
}

test("temporary fixtures are removed after a failed test", (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-failure-"));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const helper = new URL("./mail-helpers.js", import.meta.url).href;
  const env = { ...process.env, TMPDIR: parent, TEMP: parent, TMP: parent };
  delete env.NODE_TEST_CONTEXT;
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", `
    import { test } from "node:test";
    import fs from "node:fs";
    import path from "node:path";
    import { tempFaustusDir } from ${JSON.stringify(helper)};
    test("fails after writing temporary fixture", (t) => {
      const dir = tempFaustusDir(t);
      fs.writeFileSync(path.join(dir, "fixture.txt"), "synthetic data");
      fs.writeFileSync("fixture-path.txt", dir);
      throw new Error("forced fixture failure");
    });
  `], { cwd: parent, env, encoding: "utf8", windowsHide: true, timeout: 15_000 });
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stdout, /forced fixture failure/);
  const dir = fs.readFileSync(path.join(parent, "fixture-path.txt"), "utf8");
  assert.equal(path.dirname(dir), parent);
  assert.equal(fs.existsSync(dir), false, "the failed test still owns a temporary directory");
});

test("finds the Faustus folder: setting, then env vars, then sibling folders; valid only with mcp_servers/email_server.py", (t) => {
  const configured = fakeFaustus(tempFaustusDir(t));
  const fromEnv = fakeFaustus(tempFaustusDir(t));
  const sibling = fakeFaustus(tempFaustusDir(t));
  const broken = tempFaustusDir(t);
  const make = (settings, env = {}, roots = []) => createMailSource({ settings: settingsOf(settings), env, roots, discovery: { searchParents: false, commonPaths: [] }, runHelper: async () => ({}), hub: NO_HUB });
  assert.equal(make({ "mail.faustus_dir": configured }).faustusDir(), path.resolve(configured));
  assert.equal(make({}, { LEDGER_FAUSTUS_DIR: fromEnv }).faustusDir(), path.resolve(fromEnv));
  assert.equal(make({}, { FAUSTUS_DIR: fromEnv }).faustusDir(), path.resolve(fromEnv));
  assert.equal(make({}, {}, [path.join(os.tmpdir(), "nope-1"), sibling]).faustusDir(), path.resolve(sibling));
  assert.equal(make({}, {}, [broken]).faustusDir(), null);
  assert.equal(make({ "mail.faustus_dir": configured }, { LEDGER_FAUSTUS_DIR: fromEnv }).faustusDir(), path.resolve(configured), "setting beats env");
  // the family finder keeps looking when the configured folder is not Faustus (the old one refused to guess)
  assert.equal(make({ "mail.faustus_dir": broken }, {}, [sibling]).faustusDir(), path.resolve(sibling));
});

test("finds the Python of the Faustus venv", (t) => {
  for (const rel of ["venv/Scripts/python.exe", ".venv/Scripts/python.exe", "venv/bin/python", ".venv/bin/python"]) {
    const dir = fakeFaustus(tempFaustusDir(t), { python: rel });
    const source = createMailSource({ settings: settingsOf({ "mail.faustus_dir": dir }), env: {}, runHelper: async () => ({}), hub: NO_HUB });
    assert.equal(source.pythonOf(path.resolve(dir)), path.join(path.resolve(dir), rel));
  }
  const none = fakeFaustus(tempFaustusDir(t), { python: null });
  assert.equal(createMailSource({ settings: settingsOf({}), env: {}, roots: [], runHelper: async () => ({}), hub: NO_HUB }).pythonOf(none), null);
});

test("runner contract: configured identity and owner on stdin, filtered environment and hidden window", async (t) => {
  const dir = fakeFaustus(tempFaustusDir(t));
  const tokenFile = path.join(dir, "synthetic-token");
  fs.writeFileSync(tokenFile, "synthetic-ledger-token\n");
  installedMail(t, dir, tokenFile);
  const calls = [];
  const spawnFn = fakeSpawn('noise line\n{"ok": true, "messages": [], "accounts": []}\n', { calls });
  const source = createMailSource({
    settings: settingsOf({ "mail.faustus_dir": dir, "mail.faustus_owner": "sample-owner", "mail.source": "faustus" }), spawnFn, hub: NO_HUB,
    env: { LEDGER_DATA_DIR: "/secret", PATH: "/bin" },
  });
  const out = await source.scan({ since_days: 30, skip: ["<a@b>"], query: "", gmail_query: "(recibo)", subject_terms: ["recibo"] });
  assert.equal(out.ok, true);
  assert.equal(out.source, "faustus");
  const call = calls[0];
  assert.equal(call.command, path.join(path.resolve(dir), "venv/bin/python"));
  assert.deepEqual(call.args, [HELPER, path.resolve(dir)]);
  assert.equal(call.options.cwd, path.resolve(dir));
  assert.equal(call.options.windowsHide, true);
  assert.equal(call.options.env.PYTHONIOENCODING, "utf-8");
  assert.equal("LEDGER_DATA_DIR" in call.options.env, false, "the app's own variables are not passed on");
  const request = JSON.parse(call.input);
  assert.equal(request.action, "scan");
  assert.equal(request.owner, "sample-owner");
  assert.deepEqual(request.caller, { app: "ledger", token: "synthetic-ledger-token" });
  assert.equal(request.max, 300);
  assert.equal(request.since_days, 30);
  assert.deepEqual(request.skip, ["<a@b>"]);
  assert.equal(request.gmail_query, "(recibo)");
  assert.deepEqual(request.subject_terms, ["recibo"]);
  assert.ok(fs.existsSync(HELPER) && HELPER.endsWith(path.join("mail", "mail_helper.py")));
  await source.call("status", { caller: { app: "hub", token: "ignored" } });
  assert.deepEqual(JSON.parse(calls[1].input).caller, request.caller);
});

test("the last JSON line of stdout is the answer; garbage, timeouts and spawn errors become readable errors", async (t) => {
  const dir = fakeFaustus(tempFaustusDir(t));
  installedMail(t, dir);
  const run = (stdout, code = 0) => spawnHelperRunner({ helperPath: HELPER, setting: dir, env: {}, spawnFn: fakeSpawn(stdout, { code }) })("status", {});
  assert.equal((await run('{"ok": false, "error": "x"}\n{"ok": true, "n": 2}\n')).n, 2);
  assert.match((await run("Traceback...\n", 1)).error, /exit 1/);
  assert.match((await run("{not json}\n")).error, /exit 0/);
  const missing = spawnHelperRunner({ helperPath: HELPER, setting: null, env: {}, discovery: { searchParents: false, commonPaths: [] }, spawnFn: fakeSpawn("") });
  assert.match((await missing("status", {})).error, /Faustus folder not found/);
  const noPython = fakeFaustus(tempFaustusDir(t), { python: null });
  assert.match((await spawnHelperRunner({ helperPath: HELPER, setting: noPython, env: {} })("status", {})).error, /venv/);
  const throwing = spawnHelperRunner({ helperPath: HELPER, setting: dir, env: {}, spawnFn: () => { throw Object.assign(new Error("boom"), { code: "EACCES" }); } });
  assert.match((await throwing("status", {})).error, /EACCES/);
  // a helper that never answers is cut at the timeout
  const hang = () => { const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stdin = Object.assign(new EventEmitter(), { end() {} }); c.kill = () => setImmediate(() => c.emit("close", null)); return c; };
  assert.match((await spawnHelperRunner({ helperPath: HELPER, setting: dir, env: {}, spawnFn: hang })("status", {}, 50)).error, /too long/);
});

test("status is cached for five minutes (a failure for thirty seconds) and refresh bypasses it", async (t) => {
  const dir = fakeFaustus(tempFaustusDir(t));
  installedMail(t, dir);
  let now = 1_000_000;
  let calls = 0;
  let ok = true;
  const runHelper = async () => { calls++; return ok ? { ok: true, accounts: [] } : { ok: false, error: "x" }; };
  const source = createMailSource({ settings: settingsOf({ "mail.faustus_dir": dir, "mail.source": "faustus" }), env: {}, runHelper, clock: () => now, hub: NO_HUB });
  await source.status(); await source.status();
  assert.equal(calls, 1);
  now += 299_000; await source.status();
  assert.equal(calls, 1);
  now += 2_000; await source.status();
  assert.equal(calls, 2);
  await source.status({ refresh: true });
  assert.equal(calls, 3);
  ok = false; await source.status({ refresh: true });
  now += 31_000; await source.status();
  assert.equal(calls, 5, "a failed status is retried after thirty seconds");
  assert.equal((await source.status()).faustus_dir, path.resolve(dir));
});

test("default runner: spawns the venv python with stdin and reads stdout (POSIX stand-in for python)", { skip: process.platform === "win32" }, async (t) => {
  const dir = fakeFaustus(tempFaustusDir(t), { python: null });
  installedMail(t, dir);
  const python = path.join(dir, "venv", "bin", "python");
  fs.mkdirSync(path.dirname(python), { recursive: true });
  fs.writeFileSync(python, `#!/bin/sh\nread line\necho "starting"\necho "{\\"ok\\": true, \\"echo\\": $line, \\"argc\\": $#, \\"cwd\\": \\"$(pwd)\\"}"\n`, { mode: 0o755 });
  const source = createMailSource({ settings: settingsOf({ "mail.faustus_dir": dir }), env: { PATH: process.env.PATH }, roots: [], hub: NO_HUB });
  const out = await source.call("status", {});
  assert.equal(out.ok, true);
  assert.equal(out.echo.action, "status");
  assert.equal(out.argc, 2);
  assert.equal(fs.realpathSync(out.cwd), fs.realpathSync(dir));
});

test("the family helper builds the Gmail expression and the IMAP subject searches from the words it is given", (t) => {
  const probe = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("faustus_mail", ${JSON.stringify(HELPER)})
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
class Conn:
    def __init__(self): self.calls = []
    def uid(self, *a):
        self.calls.append([x for x in a if x is not None]); return ("OK", [b""])
out = {}
c = Conn(); m._search(c, "imap.gmail.com", 30, "", '(recibo OR "has pagado")', [], []); out["gmail_custom"] = c.calls
c = Conn(); m._search(c, "imap.gmail.com", 30, "", "", [], []); out["gmail_default"] = c.calls
c = Conn(); m._search(c, "imap.gmail.com", 30, "from:x", "(recibo)", [], []); out["gmail_query_wins"] = c.calls
c = Conn(); m._search(c, "mail.example.test", 30, "", "", ["recibo", "factura"], []); out["imap_terms"] = c.calls
c = Conn(); m._search(c, "mail.example.test", 30, "", "", [], []); out["imap_default_count"] = len(c.calls)
print(json.dumps(out))
`;
  const done = spawnSync("python3", ["-c", probe], { encoding: "utf-8", windowsHide: true });
  if (done.error?.code === "ENOENT") {
    t.skip("python3 not available");
    return;
  }
  assert.equal(done.status, 0, done.stderr);
  const out = JSON.parse(done.stdout.trim().split("\n").pop());
  assert.match(out.gmail_custom[0][2], /recibo OR \\"has pagado\\"/);
  assert.match(out.gmail_custom[0][2], /newer_than:30d/);
  assert.equal(out.gmail_default.length, 0, "without any search word or query nothing is read (the old copy fell back to shipping words)");
  assert.match(out.gmail_query_wins[0][2], /from:x/);
  assert.equal(out.imap_terms.length, 2);
  assert.deepEqual(out.imap_terms.map((c) => c[4]), ['"recibo"', '"factura"']);
  assert.equal(out.imap_default_count, 0);
});

test("isolated scans and direct actions never call the helper or return cached accounts", async (t) => {
  const installed = tempFaustusDir(t);
  const testData = tempFaustusDir(t);
  installedMail(t, installed);
  let mode = "auto";
  let calls = 0;
  const source = createMailSource({
    hub: NO_HUB,
    settings: (key, fallback) => key === "mail.source" ? mode : fallback,
    env: {},
    discovery: noDiscovery,
    runHelper: async () => { calls++; return { ok: true, accounts: [{ account: "synthetic" }] }; },
  });
  assert.equal((await source.status()).accounts[0].account, "synthetic");
  assert.equal(calls, 1);
  for (const [hub, dataDir, isolated] of [[TEST_HUB, installed, "hub"], [INSTALLED_HUB, testData, "data"]]) {
    configure({ hub, dataDir, tokenFile: path.join(dataDir, "mcp-token") });
    for (mode of ["auto", "faustus"]) {
      const status = await source.status();
      assert.equal(status.ok, false);
      assert.equal(status.isolated, isolated);
      assert.deepEqual(status.accounts, []);
      assert.equal(status.faustus_dir, "");
      assert.equal((await source.scan({ since_days: 14 })).isolated, isolated);
      for (const action of ["status", "scan", "read", "send"]) {
        assert.equal((await source.call(action)).isolated, isolated);
      }
    }
  }
  assert.equal(calls, 1, "no calls from an isolated configuration");
  configure({ hub: INSTALLED_HUB, dataDir: installed, tokenFile: path.join(installed, "mcp-token") });
  assert.equal((await source.status()).ok, true);
  assert.equal(calls, 2, "returning to the installation performs a fresh status check");
});

test("isolated status discards accounts when the configuration changes during a helper call", async (t) => {
  const installed = tempFaustusDir(t);
  installedMail(t, installed);
  let start;
  let finish;
  const started = new Promise((resolve) => { start = resolve; });
  const result = new Promise((resolve) => { finish = resolve; });
  const source = createMailSource({
    hub: NO_HUB,
    settings: settingsOf({ "mail.source": "faustus" }),
    env: {},
    discovery: noDiscovery,
    runHelper: () => { start(); return result; },
  });
  const status = source.status();
  await started;
  configure({ hub: TEST_HUB, dataDir: installed });
  finish({ ok: true, accounts: [{ account: "synthetic" }] });
  const answer = await status;
  assert.equal(answer.isolated, "hub");
  assert.deepEqual(answer.accounts, []);
});
