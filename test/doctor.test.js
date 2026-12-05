import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
for (const name of ["SSH_CONNECTION", "SSH_TTY"]) delete process.env[name];
const { setLanguage } = await import("../src/i18n.js");
const { AiError } = await import("../src/ai.js");
const { VoiceError } = await import("../src/voice.js");
const { checkAll, report } = await import("../src/doctor.js");
const { DEFAULTS } = await import("../src/settings.js");
setLanguage("en");

const only = (...names) => (name) => names.includes(name);
const offline = { listModels: async () => assert.fail("no AI set up"), listVoices: async () => assert.fail("no voice set up"), findVoiceKey: async () => null };
// a check as shown (its safe form, for bug reports, is tested in bug.test.js)
const row = (checks, label) => {
  const found = checks.find((check) => check.label === label);
  if (!found) return undefined;
  const { safe, ...shown } = found;
  return shown;
};
const AI = { provider: "anthropic", model: "claude-haiku" };
const VOICE = { provider: "elevenlabs", id: "adam1", name: "Adam" };

test("a Mac with the defaults: all good, nothing to fix", async () => {
  const checks = await checkAll(DEFAULTS, { platform: "darwin", has: only("afplay", "say"), env: {}, node: "24.1.0", online: offline });
  assert.deepEqual(checks.map((check) => [check.status, check.label]), [["ok", "Node"], ["ok", "Data"], ["ok", "Sound"], ["ok", "Notifications"], ["off", "Read aloud"], ["off", "AI help"]]);
  assert.match(report(checks), /All good\.$/);
});

test("Linux with nothing installed says what to install", async () => {
  const checks = await checkAll({ ...DEFAULTS, speak: true }, { platform: "linux", has: only(), env: {}, node: "22.15.0", online: offline });
  assert.deepEqual(row(checks, "Sound"), { status: "fail", label: "Sound", detail: "no player found: install paplay, aplay or ffplay" });
  assert.equal(row(checks, "Notifications").status, "warn", "the bell works, it's just not a desktop notification");
  assert.match(row(checks, "Notifications").detail, /install notify-send/);
  assert.deepEqual(row(checks, "Read aloud"), { status: "fail", label: "Read aloud", detail: "no system voice found: install espeak-ng" });
  assert.match(report(checks), /2 things to fix\.$/);
});

test("over SSH the bell is the right thing: nothing to install", async () => {
  const checks = await checkAll(DEFAULTS, { platform: "linux", has: only("aplay", "notify-send"), env: { SSH_TTY: "/dev/pts/0" }, online: offline });
  assert.deepEqual(row(checks, "Notifications"), { status: "ok", label: "Notifications", detail: "the terminal's bell" });
});

test("on Windows nothing plays: said once, nothing to fix", async () => {
  const checks = await checkAll({ ...DEFAULTS, speak: true }, { platform: "win32", has: only(), node: "24.1.0", online: offline });
  assert.deepEqual(row(checks, "Sound"), { status: "off", label: "Sound", detail: "not on Windows" });
  assert.equal(row(checks, "Read aloud"), undefined);
  assert.equal(row(checks, "Notifications").detail, "the terminal's bell");
  assert.ok(!checks.some((check) => check.status === "fail"));
});

test("an old Node and a sound that's turned off", async () => {
  const checks = await checkAll({ ...DEFAULTS, sound: false }, { platform: "linux", has: only(), node: "22.14.0", online: offline });
  assert.deepEqual(row(checks, "Node"), { status: "fail", label: "Node", detail: "22.14.0: Dracosh needs Node 22.15 or newer" });
  assert.equal(row(checks, "Sound").status, "off", "no player is no problem with sound off");
});

test("AI help: the key and address work, the model is missing, or it fails and says why", async () => {
  const ask = (listModels) => checkAll({ ...DEFAULTS, ai: AI }, { platform: "darwin", has: only("afplay", "say"), online: { ...offline, listModels } }).then((checks) => row(checks, "AI help"));
  assert.deepEqual(await ask(async () => ["claude-haiku", "claude-opus"]), { status: "ok", label: "AI help", detail: "Anthropic · claude-haiku" });
  assert.equal((await ask(async () => [])).status, "ok", "a server that lists nothing");
  assert.equal((await ask(async () => ["claude-haiku-20260101"])).status, "ok", "a short name stands for its dated versions");
  const missing = await ask(async () => ["claude-opus"]);
  assert.equal(missing.status, "warn");
  assert.match(missing.detail, /doesn't offer claude-haiku/);
  const failed = await ask(async () => {
    throw new AiError("badKey", { provider: "Anthropic" });
  });
  assert.equal(failed.status, "fail");
  assert.equal(failed.detail, new AiError("badKey", { provider: "Anthropic" }).message);
});

test("a natural voice: found in the account, gone, no key, or nothing to play it with", async () => {
  const check = (online, has = only("afplay", "say")) => checkAll({ ...DEFAULTS, speak: true, voice: VOICE }, { platform: "darwin", has, online: { ...offline, ...online } }).then((checks) => row(checks, "Voice"));
  const seen = [];
  const listVoices = async (options) => (seen.push(options), [{ id: "adam1", name: "Adam" }]);
  assert.deepEqual(await check({ listVoices, findVoiceKey: async () => ({ key: "el-1" }) }), { status: "ok", label: "Voice", detail: "ElevenLabs · Adam" });
  assert.equal(seen[0].key, "el-1");
  assert.equal((await check({ listVoices: async () => [] })).status, "fail");
  const noKey = await check({
    listVoices: async ({ key }) => {
      if (!key) throw new VoiceError("noKey");
      return [];
    }
  });
  assert.equal(noKey.detail, new VoiceError("noKey").message);
  const linux = await checkAll({ ...DEFAULTS, speak: true, voice: VOICE }, { platform: "linux", has: only("aplay", "espeak-ng"), online: offline });
  assert.equal(row(linux, "Voice").status, "fail");
  assert.match(row(linux, "Voice").detail, /install ffplay \(ffmpeg\) or paplay/);
  assert.deepEqual(row(linux, "Read aloud"), { status: "ok", label: "Read aloud", detail: "espeak-ng" });

  const quiet = await checkAll({ ...DEFAULTS, speak: false, voice: VOICE }, { platform: "darwin", has: only("afplay", "say"), online: offline });
  assert.equal(row(quiet, "Voice"), undefined, "with Read aloud off the voice isn't used: not checked, no request");
});

test("the data folder: not there yet, damaged, or read-only", async () => {
  const fresh = await checkAll(DEFAULTS, { platform: "darwin", has: only("afplay"), home: join(mkdtempSync(join(tmpdir(), "dracosh-")), "new"), online: offline });
  assert.equal(row(fresh, "Data").status, "ok");
  assert.match(row(fresh, "Data").detail, /not created yet/);

  const nested = await checkAll(DEFAULTS, { platform: "darwin", has: only("afplay"), home: join(mkdtempSync(join(tmpdir(), "dracosh-")), "a", "b", ".dracosh"), online: offline });
  assert.equal(row(nested, "Data").status, "ok", "the first start makes the folders on the way too");

  for (const file of ["library.json", "settings.json"]) {
    writeFileSync(join(process.env.DRACOSH_HOME, file), "{ not json");
    try {
      const damaged = await checkAll(DEFAULTS, { platform: "darwin", has: only("afplay"), online: offline });
      assert.equal(row(damaged, "Data").status, "fail", `${file}: the app would quietly use the defaults`);
      assert.ok(row(damaged, "Data").detail.includes(file));
    } finally {
      rmSync(join(process.env.DRACOSH_HOME, file));
    }
  }
});

test("a data folder that can't be written to", { skip: (process.platform === "win32" || process.getuid?.() === 0) && "permissions don't apply here" }, async () => {
  const home = mkdtempSync(join(tmpdir(), "dracosh-"));
  chmodSync(home, 0o500);
  try {
    const checks = await checkAll(DEFAULTS, { platform: "darwin", has: only("afplay"), home, online: offline });
    assert.equal(row(checks, "Data").status, "fail");
    assert.match(row(checks, "Data").detail, /can't be written to/);
  } finally {
    chmodSync(home, 0o700);
  }
});

test("the report lines up its columns and counts what to fix", () => {
  const text = report([
    { status: "ok", label: "Node", detail: "24.1.0" },
    { status: "fail", label: "Notifications", detail: "x" },
    { status: "off", label: "AI help", detail: "off" }
  ]);
  assert.deepEqual(text.split("\n").slice(2, 5), ["  ✓ Node           24.1.0", "  ✗ Notifications  x", "  – AI help        off"]);
  assert.match(text, /1 thing to fix\.$/);
});
