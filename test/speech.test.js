import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
const { createSpeech, findSpeech } = await import("../src/speech.js");
const { createAlerts } = await import("../src/alerts.js");

const ESPEAK_VOICES = readFileSync(fileURLToPath(new URL("./fixtures/espeak-voices.txt", import.meta.url)), "utf8");
const SAY_VOICES = ["Zosia               pl_PL    # Witaj", "Daniel              en_GB    # Hello", "Samantha (Enhanced) en_US    # Hello", "Rishi               en_IN    # Hello", "Zarvox              en_US    # Hello", "Nora                nb_NO    # Hei"].join("\n");
const only = (...names) => (name) => names.includes(name);

// a stand-in for execFile: answers the voice list, notes every other run
const fakeRun = (list) => {
  const runs = [];
  const run = (command, args, done) => {
    if (args.includes("?") || args.includes("--voices")) setImmediate(() => done(null, list));
    else {
      runs.push([command, ...args]);
      setImmediate(() => done(null));
    }
    return { kill: () => runs.push(["killed", command]) };
  };
  return { runs, run };
};

test("macOS speaks with say, Linux with espeak-ng when it's installed, Windows not at all", () => {
  assert.equal(findSpeech({ platform: "darwin", has: only("say") }), "say");
  assert.equal(findSpeech({ platform: "linux", has: only("espeak-ng") }), "espeak-ng");
  assert.equal(findSpeech({ platform: "linux", has: only() }), null);
  assert.equal(findSpeech({ platform: "win32", has: only("espeak-ng") }), null);
  assert.equal(createSpeech({ name: null }), null);
});

test("espeak-ng picks the voice most learners mean for each language", async () => {
  const speech = createSpeech({ name: "espeak-ng", ...fakeRun(ESPEAK_VOICES) });
  const picks = {};
  for (const lang of ["en", "pt", "es", "fr", "zh", "no", "nn", "de", "pl", "uk", "la", "ja", "xx"]) picks[lang] = await speech.voiceFor(lang);
  assert.deepEqual(picks, { en: "en-us", pt: "pt", es: "es", fr: "fr-fr", zh: "cmn", no: "nb", nn: "nb", de: "de", pl: "pl", uk: "uk", la: "la", ja: "ja", xx: null });
});

test("say picks a better voice in the region learners mean, and no novelty voice", async () => {
  const speech = createSpeech({ name: "say", ...fakeRun(SAY_VOICES) });
  assert.equal(await speech.voiceFor("en"), "Samantha (Enhanced)");
  assert.equal(await speech.voiceFor("pl"), "Zosia");
  assert.equal(await speech.voiceFor("no"), "Nora", "Norwegian is read as Bokmål");
  assert.equal(await speech.voiceFor("de"), null);
});

test("espeak-ng writes the word at the set volume to a file; say leaves the volume to the player", async () => {
  const linux = fakeRun(ESPEAK_VOICES);
  const espeak = createSpeech({ name: "espeak-ng", run: linux.run });
  await new Promise((done) => espeak.render("pl", "-kot", "/t/w.wav", 0.4, done));
  assert.deepEqual(linux.runs, [["espeak-ng", "-v", "pl", "-a", "40", "-w", "/t/w.wav", "--", "-kot"]], "a word starting with a dash is still a word");
  assert.equal(espeak.ext, "wav");
  assert.equal(espeak.playVolume(0.4), 1);

  const mac = fakeRun(SAY_VOICES);
  const say = createSpeech({ name: "say", run: mac.run });
  await new Promise((done) => say.render("Zosia", "kot", "/t/w.aiff", 0.4, done));
  assert.deepEqual(mac.runs, [["say", "-v", "Zosia", "-o", "/t/w.aiff", "--", "kot"]]);
  assert.equal(say.playVolume(0.4), 0.4);
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("on Linux a word is read by espeak-ng and played like the sounds are", async () => {
  const linux = fakeRun(ESPEAK_VOICES);
  const played = [];
  const player = { play: (file, volume, done) => (played.push([file.split(/[/\\]/).pop().split(".").pop(), volume]), done?.(), { kill: () => {} }) };
  const alerts = createAlerts({ speak: true, volume: 0.6, system: createSpeech({ name: "espeak-ng", run: linux.run }), voicePlayer: player, player });
  await alerts.speak("żółw", "pl");
  await wait(700);
  assert.deepEqual(linux.runs[0].slice(0, 5), ["espeak-ng", "-v", "pl", "-a", "60"]);
  assert.equal(played.length, 1);
});

test("with no system voice and no natural one, nothing is read and nothing breaks", async () => {
  const played = [];
  const player = { play: (file) => played.push(file), silent: true };
  const alerts = createAlerts({ speak: true, system: null, voicePlayer: player, player });
  await alerts.speak("kot", "pl");
  await wait(700);
  assert.deepEqual(played, []);
});

test("a word with a character no program can take (NUL) is read without it, never a crash", async () => {
  const linux = fakeRun(ESPEAK_VOICES);
  const player = { play: (file, volume, done) => (done?.(), { kill: () => {} }) };
  const alerts = createAlerts({ speak: true, system: createSpeech({ name: "espeak-ng", run: linux.run }), voicePlayer: player, player });
  await alerts.speak("kot\0pies", "pl");
  await wait(700);
  assert.equal(linux.runs[0].at(-1), "kotpies");
});
