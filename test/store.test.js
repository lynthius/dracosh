import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// HOME is read when the module loads, so point it at a temp folder first (each test file runs in its own process)
process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
const { loadSettingsRaw, loadState, patchSettings, saveState } = await import("../src/store.js");

test("many saves in quick succession all succeed and the last one wins", async () => {
  const state = { version: 1, items: {}, newToday: { date: "", count: 0 }, n: 0 };
  const saves = [];
  for (let i = 1; i <= 25; i++) {
    state.n = i;
    saves.push(saveState(state));
  }
  await Promise.all(saves); // no ENOENT from a shared temp file
  assert.equal((await loadState()).n, 25);
});

test("a save snapshots the state at the moment it is called", async () => {
  const state = { version: 1, items: {}, newToday: { date: "", count: 0 }, n: 1 };
  const pending = saveState(state);
  state.n = 2; // changed after the call, before the write happened
  await pending;
  assert.equal((await loadState()).n, 1);
});

test("a broken settings.json is set aside before a change writes over it", async () => {
  const file = join(process.env.DRACOSH_HOME, "settings.json");
  const typo = '{ "language": "pl", "dailyGoal": 50, }';
  writeFileSync(file, typo);
  await patchSettings({ sound: false });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { sound: false });
  const kept = readdirSync(process.env.DRACOSH_HOME).filter((name) => name.startsWith("settings.json.damaged-"));
  assert.equal(kept.length, 1);
  assert.equal(readFileSync(join(process.env.DRACOSH_HOME, kept[0]), "utf8"), typo, "the hand edit is still there to fix");
  writeFileSync(file, "[]");
  await patchSettings({ volume: 0.5 });
  assert.equal(readFileSync(join(process.env.DRACOSH_HOME, kept[0]), "utf8"), typo, "one a day: the first one isn't written over");
  await patchSettings({ sound: true });
  assert.equal(readdirSync(process.env.DRACOSH_HOME).filter((name) => name.startsWith("settings.json.damaged-")).length, 1, "a good file isn't set aside");
});

test("settings changed several times in a row keep every change", async () => {
  await Promise.all([patchSettings({ language: "pl" }), patchSettings({ homeLanguage: "pl" }), patchSettings({ learningLanguage: "en" })]);
  const saved = await loadSettingsRaw();
  assert.deepEqual([saved.language, saved.homeLanguage, saved.learningLanguage], ["pl", "pl", "en"]);
});
