import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
after(() => rmSync(process.env.DRACOSH_HOME, { recursive: true, force: true }));
const { checksForUpdates, compareVersions, howToUpdate, knownUpdate, refreshUpdate, updateLine, VERSION } = await import("../src/update.js");
const { checkAll } = await import("../src/doctor.js");

const DAY = 24 * 60 * 60 * 1000;
let file = 0;
const freshFile = () => join(process.env.DRACOSH_HOME, `update-${++file}.json`);

// a stand-in for npm's registry on a random local port: answers `reply()` and counts the questions
async function registry(reply = () => ({ version: "9.0.0" })) {
  const asked = { count: 0 };
  const server = createServer((req, res) => {
    asked.count++;
    const body = reply(req);
    if (body === "hang") return; // never answers
    res.writeHead(body ? 200 : 500, { "content-type": "application/json" });
    res.end(JSON.stringify(body ?? {}));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/dracosh/latest`;
  return { url, asked, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
}

test("versions compare by their numbers, and a pre-release comes before its release", () => {
  assert.equal(compareVersions("1.10.0", "1.9.2"), 1);
  assert.equal(compareVersions("1.0.0", "1.0.0"), 0);
  assert.equal(compareVersions("0.9.0", "1.0.0"), -1);
  assert.equal(compareVersions("1.1.0-beta.1", "1.1.0"), -1);
  assert.equal(compareVersions("1.1.0", "1.1.0-beta.1"), 1);
  assert.equal(compareVersions("2.0.0", "1.99.99"), 1);
  assert.equal(compareVersions("1.1.0-beta.10", "1.1.0-beta.2"), 1);
  assert.equal(compareVersions("1.1.0-beta", "1.1.0-beta.1"), -1);
  assert.equal(compareVersions("1.1.0-1", "1.1.0-alpha"), -1);
  assert.equal(compareVersions("1.0.0-rc-2", "1.0.0-rc-1"), 1);
});

test("the check is off when turned off, without a terminal or on CI", () => {
  const tty = true;
  assert.equal(checksForUpdates({ updateCheck: true }, { env: {}, tty }), true);
  assert.equal(checksForUpdates({ updateCheck: false }, { env: {}, tty }), false);
  assert.equal(checksForUpdates({ updateCheck: true }, { env: { NO_UPDATE_NOTIFIER: "1" }, tty }), false);
  assert.equal(checksForUpdates({ updateCheck: true }, { env: { CI: "true" }, tty }), false);
  assert.equal(checksForUpdates({ updateCheck: true }, { env: {}, tty: false }), false);
});

test("npm is asked at most once a day, and the newer version is told only when it is newer", async () => {
  const npm = await registry();
  const at = freshFile();
  try {
    const now = Date.now();
    await refreshUpdate({ now, file: at, url: npm.url });
    assert.equal(npm.asked.count, 1);
    assert.equal(await knownUpdate({ current: "1.0.0", file: at }), "9.0.0");
    assert.equal(await knownUpdate({ current: "9.0.0", file: at }), null, "the same version");
    assert.equal(await knownUpdate({ current: "10.0.0", file: at }), null, "an older one");
    await refreshUpdate({ now: now + DAY - 1, file: at, url: npm.url });
    assert.equal(npm.asked.count, 1, "not again the same day");
    await refreshUpdate({ now: now + DAY, file: at, url: npm.url });
    assert.equal(npm.asked.count, 2, "a day later");
    await refreshUpdate({ now: now - DAY, file: at, url: npm.url });
    assert.equal(npm.asked.count, 3, "a clock set back doesn't stop it for good");
  } finally {
    await npm.close();
  }
});

test("a failed check says nothing, keeps what was found before and waits a day", async () => {
  const at = freshFile();
  writeFileSync(at, JSON.stringify({ checkedAt: 0, latest: "5.0.0" }));
  const npm = await registry(() => null); // a server error
  try {
    const now = Date.now();
    await refreshUpdate({ now, file: at, url: npm.url });
    assert.deepEqual(JSON.parse(readFileSync(at, "utf8")), { checkedAt: now, latest: "5.0.0" });
    await refreshUpdate({ now: now + 1000, file: at, url: npm.url });
    assert.equal(npm.asked.count, 1);
  } finally {
    await npm.close();
  }
  const gone = await registry();
  await gone.close(); // its port, with nothing listening on it any more
  const offline = freshFile();
  await refreshUpdate({ file: offline, url: gone.url });
  assert.equal(JSON.parse(readFileSync(offline, "utf8")).latest, null);
});

test("an answer that isn't a version is ignored", async () => {
  const npm = await registry(() => ({ version: "9.9.9\x1b]0;hi\x07" }));
  const at = freshFile();
  try {
    await refreshUpdate({ file: at, url: npm.url });
    assert.equal(await knownUpdate({ current: "1.0.0", file: at }), null);
  } finally {
    await npm.close();
  }
  const edited = freshFile();
  writeFileSync(edited, JSON.stringify({ checkedAt: Date.now(), latest: "9.9.9\x1b[2J" })); // a file changed by hand
  assert.equal(await knownUpdate({ current: "1.0.0", file: edited }), null);
});

test("closing the quiz stops a slow check, and it runs again next time", async () => {
  const npm = await registry(() => "hang");
  const at = freshFile();
  try {
    const stop = new AbortController();
    const running = refreshUpdate({ file: at, url: npm.url, signal: stop.signal });
    setTimeout(() => stop.abort(), 50);
    const started = Date.now();
    await running;
    assert.ok(Date.now() - started < 1000, "doesn't wait for the timeout");
    assert.throws(() => readFileSync(at), /ENOENT/, "nothing saved");
  } finally {
    await npm.close();
  }
});

test("a damaged record is the same as none", async () => {
  const at = freshFile();
  writeFileSync(at, "{ not json");
  assert.equal(await knownUpdate({ current: "1.0.0", file: at }), null);
});

test("the line says both versions and how to update, the npx way when run through npx", () => {
  assert.equal(howToUpdate({}), "npm install -g dracosh");
  assert.equal(howToUpdate({ npm_command: "exec" }), "npx dracosh@latest");
  assert.equal(updateLine("9.0.0", { current: "1.0.0", env: {} }), "Dracosh 9.0.0 is out (you have 1.0.0): npm install -g dracosh");
});

test("doctor tells about a newer version the quiz found, and asks nobody itself", async () => {
  const home = mkdtempSync(join(tmpdir(), "dracosh-"));
  try {
    const options = { platform: "linux", has: () => false, env: {}, node: "24.1.0", home, online: { listModels: async () => [], listVoices: async () => [], findVoiceKey: () => null } };
    const without = await checkAll({}, options);
    assert.equal(without.some((check) => check.label === "Dracosh"), false);
    writeFileSync(join(home, "update.json"), JSON.stringify({ checkedAt: Date.now(), latest: "99.0.0" }));
    const row = (await checkAll({}, options)).find((check) => check.label === "Dracosh");
    assert.equal(row.status, "warn");
    assert.match(row.detail, new RegExp(`99\\.0\\.0 is out, you have ${VERSION.replace(/\./g, "\\.")}`));
    const off = await checkAll({ updateCheck: false }, options);
    assert.equal(off.some((check) => check.label === "Dracosh"), false, "turned off: doctor stays quiet too");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
