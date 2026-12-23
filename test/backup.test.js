import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
const { DATA_FILES, loadLibrary, loadState, saveLibrary, saveState, patchSettings } = await import("../src/store.js");
const { backupNow, dailyBackup, KEEP, listBackups, restoreBackup, saveUpgraded, withDailyBackup } = await import("../src/backup.js");
const { addCard, createDeck } = await import("../src/library.js");

const DAY = 86_400_000;
const start = new Date("2026-03-01T10:00:00").getTime();

test("nothing to back up on a fresh install", async () => {
  assert.equal(await dailyBackup(start), null);
  assert.deepEqual(await listBackups(), []);
});

test("one daily backup per day, holding the library, progress and settings", async () => {
  const library = await loadLibrary();
  const deck = createDeck(library, { name: "Spanish" });
  addCard(library, deck.id, { front: "gato", back: ["cat"] });
  await saveLibrary(library);
  await saveState({ version: 1, items: { [`${library.cards[0].id}:en-pl`]: { box: 2, due: start } }, newToday: { date: "", count: 0 } });
  await patchSettings({ volume: 0.3 });

  assert.ok(await dailyBackup(start));
  assert.equal(await dailyBackup(start + 3_600_000), null, "not twice on the same day");
  const [backup] = await listBackups();
  assert.deepEqual({ reason: backup.reason, decks: backup.decks, cards: backup.cards, practiced: backup.practiced }, { reason: "daily", decks: 1, cards: 1, practiced: 1 });
});

test("only the last daily backups are kept", async () => {
  for (let day = 1; day <= KEEP + 3; day++) await dailyBackup(start + day * DAY);
  const daily = (await listBackups()).filter((b) => b.reason === "daily");
  assert.equal(daily.length, KEEP);
  assert.equal(daily[0].created, start + (KEEP + 3) * DAY, "newest first");
});

test("a restore brings everything back, and can itself be undone", async () => {
  const [before] = await listBackups();
  const library = await loadLibrary();
  library.cards = [];
  await saveLibrary(library);
  await saveState({ version: 1, items: {}, newToday: { date: "", count: 0 } });

  await restoreBackup(before.file, start + 20 * DAY);
  assert.equal((await loadLibrary()).cards.length, 1);
  assert.equal(Object.keys((await loadState()).items).length, 1);

  const undo = (await listBackups()).find((b) => b.reason === "before-restore");
  assert.equal(undo.cards, 0, "what was there right before the restore");
});

test("a file the backup doesn't have is left alone on restore", async () => {
  const file = await backupNow("test", start + 30 * DAY);
  const { readJson, writeJson } = await import("../src/store.js");
  const backup = await readJson(file);
  delete backup.files.settings;
  delete backup.files.state;
  await writeJson(file, backup);
  await restoreBackup(file, start + 31 * DAY);
  assert.equal(existsSync(DATA_FILES.state), true, "a restore never deletes progress");
  assert.equal(existsSync(DATA_FILES.settings), true);
});

test("a restore works even when the current library is too damaged to read", async () => {
  const { readdirSync, writeFileSync } = await import("node:fs");
  const good = (await listBackups()).find((b) => b.cards > 0);
  writeFileSync(DATA_FILES.library, '{"version":1,"decks":[');
  await restoreBackup(good.file, start + 40 * DAY);
  assert.equal((await loadLibrary()).cards.length, good.cards);
  assert.ok(readdirSync(process.env.DRACOSH_HOME).some((name) => name.startsWith("library.json.damaged-")), "the damaged file is kept aside");
});

test("a backup file without its data is skipped, not a crash", async () => {
  const { writeFileSync } = await import("node:fs");
  const { BACKUP_DIR } = await import("../src/backup.js");
  writeFileSync(join(BACKUP_DIR, "2030-01-01_00-00-00-daily.json"), JSON.stringify({ format: 1, created: 0, reason: "daily" }));
  assert.ok((await listBackups()).every((b) => b.file && !b.file.includes("2030-01-01")));
});

test("no daily backup while a data file is damaged, so the good ones are kept", async () => {
  const { writeFileSync, readFileSync } = await import("node:fs");
  const before = (await listBackups()).filter((b) => b.reason === "daily").map((b) => b.file);
  const good = readFileSync(DATA_FILES.library, "utf8");
  writeFileSync(DATA_FILES.library, '{"decks":[');
  for (let day = 50; day < 60; day++) assert.equal(await dailyBackup(start + day * DAY), null);
  assert.deepEqual((await listBackups()).filter((b) => b.reason === "daily").map((b) => b.file), before);
  writeFileSync(DATA_FILES.library, good);
});

test("broken settings don't stop the daily backup of cards and progress", async () => {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(DATA_FILES.settings, "{bad");
  const file = await dailyBackup(start + 70 * DAY);
  assert.ok(file, "a backup is still made");
  const [latest] = await listBackups();
  assert.ok(latest.cards > 0);
  writeFileSync(DATA_FILES.settings, "{}");
});

test("progress from Dracosh 0.5 is backed up as it was, then saved for FSRS, once", async () => {
  const { readFileSync } = await import("node:fs");
  const v1 = { version: 1, items: { "x:en-pl": { box: 5, due: start + 90 * DAY, last: start + 60 * DAY, seen: 5, correct: 5, wrong: 0, streak: 5 } }, newToday: { date: "", count: 0 } };
  await saveState(v1);
  const state = await loadState();
  assert.equal(JSON.parse(readFileSync(DATA_FILES.state, "utf8")).version, 1, "loading alone writes nothing");
  assert.equal(await saveUpgraded(state, start + 80 * DAY), true);
  const backup = (await listBackups()).find((b) => b.reason === "before-upgrade");
  assert.deepEqual(JSON.parse(readFileSync(backup.file, "utf8")).files.state, v1, "the backup holds the boxes");
  const saved = JSON.parse(readFileSync(DATA_FILES.state, "utf8"));
  assert.equal(saved.version, 2);
  assert.deepEqual([saved.items["x:en-pl"].phase, saved.items["x:en-pl"].stability], ["review", 30]);
  assert.equal(await saveUpgraded(await loadState(), start + 81 * DAY), false, "nothing more to do");
});

test("a quiz left open past midnight backs up the day before as it ended, before the new day's first save", async () => {
  const library = await loadLibrary();
  if (!library.decks.length) createDeck(library, { name: "Open" });
  await saveLibrary(library);
  for (let i = 0; i < KEEP; i++) await backupNow("before-import", start + 90 * DAY + i * 1000); // listing takes a moment
  const from = start + 100 * DAY;
  let at = from;
  const progress = (mark) => ({ version: 2, items: {}, newToday: { date: "", count: 0 }, mark });
  const save = withDailyBackup(saveState, () => at);
  const dailies = async () => (await listBackups()).filter((b) => b.reason === "daily" && b.created >= from);
  await save(progress("evening"));
  assert.equal((await dailies()).length, 0, "the day it started: the start took that one");
  at += DAY;
  await Promise.all([save(progress("morning")), save(progress("morning, a tip"))]); // an answer and a tip at once
  const [daily, ...more] = await dailies();
  assert.equal(more.length, 0, "once a day");
  assert.equal(JSON.parse(readFileSync(daily.file, "utf8")).files.state.mark, "evening", "the day before, as it ended");
  assert.equal((await loadState()).mark, "morning, a tip", "every save still happens, in order");
});

test("a damaged progress file isn't taken as the daily backup; one from a newer Dracosh still is", async () => {
  const at = start + 200 * DAY;
  await saveState({ version: 2, items: { x: { due: "soon" } }, newToday: { date: "", count: 0 } });
  assert.equal(await dailyBackup(at), null, "not a daily one of it");
  await saveState({ version: 99, items: {}, newToday: { date: "", count: 0 } });
  const file = await dailyBackup(at + DAY);
  assert.ok(file);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).files.state.version, 99);
});

test("restoring the oldest backup never deletes it", async () => {
  const from = start + 300 * DAY;
  await saveState({ version: 2, items: {}, newToday: { date: "", count: 0 } });
  for (let i = 0; i < KEEP; i++) await backupNow("before-import", from + i * DAY);
  const oldest = (await listBackups()).filter((b) => b.reason === "before-import" && b.created >= from).at(-1);
  await restoreBackup(oldest.file, from + 20 * DAY);
  assert.ok(existsSync(oldest.file));
});
