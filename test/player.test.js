import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
const { createPlayer, findPlayers, playCommand, scaledWav } = await import("../src/player.js");
const { createAlerts } = await import("../src/alerts.js");

const only = (...names) => (name) => names.includes(name);

test("macOS plays with afplay, Linux with paplay, aplay or ffplay, Windows through PowerShell", () => {
  assert.deepEqual(findPlayers({ platform: "darwin", has: only("afplay", "paplay") }), ["afplay"]);
  assert.deepEqual(findPlayers({ platform: "darwin", has: only() }), []);
  assert.deepEqual(findPlayers({ platform: "linux", has: only("ffplay", "aplay", "paplay") }), ["paplay", "aplay", "ffplay"]);
  assert.deepEqual(findPlayers({ platform: "linux", has: only("ffplay") }), ["ffplay"]);
  assert.deepEqual(findPlayers({ platform: "linux", has: only() }), []);
  assert.deepEqual(findPlayers({ platform: "freebsd", has: only("aplay") }), ["aplay"], "other Unixes look the same way");
  assert.deepEqual(findPlayers({ platform: "win32", has: only() }), ["powershell.exe"]);
});

test("players with a volume control get the level, in their own scale", () => {
  assert.deepEqual(playCommand("afplay", "/s/a.wav", 0.5).args, ["-v", "0.5", "/s/a.wav"]);
  assert.deepEqual(playCommand("paplay", "/s/a.wav", 0.5).args, ["--volume=52016", "/s/a.wav"], "PulseAudio's cubic scale");
  assert.deepEqual(playCommand("paplay", "/s/a.wav", 1).args, ["--volume=65536", "/s/a.wav"]);
  assert.deepEqual(playCommand("ffplay", "/s/a.wav", 0.3).args, ["-nodisp", "-autoexit", "-loglevel", "quiet", "-volume", "30", "/s/a.wav"]);
  assert.equal(playCommand("afplay", "/s/a.wav", 0.5).env, undefined, "the app's own environment");
});

// a tiny 16-bit mono wav: a 44-byte header and the given samples
const wav = (samples) => {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(s, i * 2));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
};

test("a player without a volume control gets a quieter copy of the sound, made again when it's gone", () => {
  const dir = mkdtempSync(join(tmpdir(), "dracosh-wav-"));
  const cache = join(dir, "cache");
  const file = join(dir, "ask.wav");
  writeFileSync(file, wav([1000, -1000, 32767, 0]));
  const out = scaledWav(file, 0.5, cache);
  assert.match(out, /[/\\]50[/\\]ask-[0-9a-f]{8}\.wav$/);
  const data = readFileSync(out);
  assert.deepEqual(data.subarray(0, 44), readFileSync(file).subarray(0, 44), "the header is kept");
  assert.deepEqual([0, 1, 2, 3].map((i) => data.readInt16LE(44 + i * 2)), [500, -500, 16384, 0]);
  assert.deepEqual(readFileSync(file).readInt16LE(44), 1000, "the original stays as it was");
  assert.equal(scaledWav(file, 1, cache), file, "full volume plays the original");
  assert.equal(scaledWav(join(dir, "missing.wav"), 0.5, cache), join(dir, "missing.wav"), "a copy that can't be made falls back to the original");

  assert.deepEqual(playCommand("aplay", file, 0.5, cache).args, ["-q", out]);
  rmSync(cache, { recursive: true });
  assert.deepEqual(playCommand("aplay", file, 0.5, cache).args, ["-q", out], "the system cleaned its temp folder");
  assert.ok(existsSync(out));
  assert.deepEqual(readdirSync(join(cache, "50")), [`${out.split(/[/\\]/).pop()}`], "no half-written files left");
});

test("a new version of a sound gets a new quieter copy, not last version's", () => {
  const dir = mkdtempSync(join(tmpdir(), "dracosh-wav-"));
  const cache = join(dir, "cache");
  for (const [version, sample] of [["0.8", 1000], ["0.9", 2000]]) {
    mkdirSync(join(dir, version));
    writeFileSync(join(dir, version, "ask.wav"), wav([sample]));
  }
  const old = scaledWav(join(dir, "0.8", "ask.wav"), 0.5, cache);
  const fresh = scaledWav(join(dir, "0.9", "ask.wav"), 0.5, cache);
  assert.notEqual(old, fresh);
  assert.equal(readFileSync(fresh).readInt16LE(44), 1000);
});

test("Windows gets the quieter copy's path through the environment, never inside the command", () => {
  const dir = mkdtempSync(join(tmpdir(), "dracosh-wav-"));
  const file = join(dir, "ask.wav");
  writeFileSync(file, wav([1000]));
  const { command, args, env } = playCommand("powershell.exe", file, 0.2, join(dir, "O’Brien's"));
  assert.equal(command, "powershell.exe");
  assert.deepEqual(args, ["-NoProfile", "-NonInteractive", "-Command", "(New-Object Media.SoundPlayer $env:DRACOSH_SOUND).PlaySync()"]);
  assert.match(env.DRACOSH_SOUND, /O’Brien's[/\\]20[/\\]ask-[0-9a-f]{8}\.wav$/);
  assert.ok(Object.entries(process.env).every(([key, value]) => env[key] === value), "the rest of the environment comes along");
});

// a stand-in for execFile: notes each run and fails the players listed in `broken`
const fakeRun = (broken = []) => {
  const runs = [];
  const run = (command, args, options, done) => {
    runs.push(command);
    setImmediate(() => done(broken.includes(command) ? Object.assign(new Error("failed"), { code: 1, killed: false, signal: null }) : null));
  };
  return { runs, run };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("a player that fails hands the sound to the next one, and is left out for the rest of the run", async () => {
  const { runs, run } = fakeRun(["paplay"]);
  const player = createPlayer({ players: ["paplay", "aplay", "ffplay"], run, dir: mkdtempSync(join(tmpdir(), "dracosh-wav-")) });
  player.play("/s/a.wav", 1);
  await settle();
  assert.deepEqual(runs, ["paplay", "aplay"]);
  player.play("/s/a.wav", 1);
  await settle();
  assert.deepEqual(runs, ["paplay", "aplay", "aplay"]);
});

test("with no player that works, sounds stay silent", async () => {
  const { runs, run } = fakeRun(["paplay", "aplay"]);
  const player = createPlayer({ players: ["paplay", "aplay"], run });
  player.play("/s/a.wav", 1);
  await settle();
  player.play("/s/a.wav", 1);
  await settle();
  assert.deepEqual(runs, ["paplay", "aplay"]);
  assert.doesNotThrow(() => createPlayer({ players: [], run }).play("/s/a.wav", 1));
});

test("alerts send their sounds to the player, at the set volume, and none when sound is off", () => {
  const played = [];
  const player = { play: (file, volume) => played.push([file.split(/[/\\]/).slice(-3).join("/"), volume]) };
  createAlerts({ player, volume: 0.7 }).result("wrong");
  assert.deepEqual(played, [["assets/sounds/wrong.wav", 0.7]]);
  createAlerts({ player, sound: false }).play("ask");
  assert.equal(played.length, 1);
});
