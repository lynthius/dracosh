import { t } from "./i18n.js";
import { constants, copyFile, readdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { dayKey } from "./dates.js";
import { upgradeLibrary } from "./library.js";
import { checkState, DATA_FILES, HOME, loadSettingsRaw, readJson, saveState, writeJson } from "./store.js";

// A backup is one JSON file in ~/.dracosh/backups holding the library, progress and settings as they
// were. One is taken on the first start of each day, and right before anything that changes a lot at
// once (a restore, an import, a deletion or a reset).
export const BACKUP_DIR = join(HOME, "backups");
const BACKUP_FORMAT = 1;
export const KEEP = 7; // per kind: the last 7 daily ones, and the last 7 taken before an operation

// "2026-10-09T21:15:03.120Z" → "2026-10-09_21-15-03", so file names sort by time
const stamp = (now) => new Date(now).toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "-");

// What a backup holds, as an object: the library, progress and settings now. `dracosh export x.json`
// writes it, and `dracosh import x.json` (or a restore) brings it back. A damaged file is left out.
export async function backupData(reason, now = Date.now()) {
  const files = {};
  for (const [name, file] of Object.entries(DATA_FILES)) {
    const data = await readJson(file, null).catch(() => null);
    if (data) files[name] = data;
  }
  return { format: BACKUP_FORMAT, created: now, reason, files };
}

// what the quiz would refuse to open: valid JSON in the wrong shape counts as damaged too (a file from a
// newer Dracosh isn't damage, and is backed up as it is)
const checks = { library: (data) => upgradeLibrary(data), state: (data) => checkState(data) }; // both only read
const usable = (name, data) => {
  try {
    checks[name]?.(data);
  } catch (err) {
    if (err.damaged) throw err;
  }
};

// → the file it wrote, or null when there is nothing to back up (or, with `skipDamaged`, when a data file
// is too damaged to use: a backup missing the library would push the good ones out). Otherwise a damaged
// file is set aside as it is (library.json.damaged-<day>, one a day) and the backup goes on, so a
// restore still works. `keep`: a backup file that stays, however old (the one being restored).
export async function backupNow(reason, now = Date.now(), { skipDamaged = false, keep = null } = {}) {
  const files = {};
  for (const [name, file] of Object.entries(DATA_FILES)) {
    try {
      const data = await readJson(file, null);
      if (data) usable(name, data);
      if (data) files[name] = data;
    } catch {
      if (name === "settings") continue; // broken settings just mean the defaults: back up the rest
      if (skipDamaged) return null;
      await copyFile(file, `${file}.damaged-${dayKey(now)}`, constants.COPYFILE_EXCL).catch(() => {}); // one a day: the first stays
    }
  }
  if (!Object.keys(files).length) return null;
  const file = join(BACKUP_DIR, `${stamp(now)}-${reason}.json`);
  await writeJson(file, { format: BACKUP_FORMAT, created: now, reason, files });
  await prune(keep);
  return file;
}

async function backupFiles() {
  try {
    return (await readdir(BACKUP_DIR)).filter((name) => name.endsWith(".json")).sort().reverse(); // newest first
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
}

const isDaily = (name) => name.endsWith("-daily.json");

async function prune(keep) {
  const names = await backupFiles();
  const old = [...names.filter(isDaily).slice(KEEP), ...names.filter((name) => !isDaily(name)).slice(KEEP)];
  await Promise.all(old.filter((name) => !keep || name !== basename(keep)).map((name) => rm(join(BACKUP_DIR, name), { force: true })));
}

// a quiz left open for days still takes each day's backup: before the first save of a new day
export function withDailyBackup(save, now = Date.now) {
  let day = dayKey(now());
  let backup = Promise.resolve();
  return async (...args) => {
    const today = dayKey(now());
    if (today !== day) {
      day = today;
      backup = dailyBackup(now()).catch(() => {});
    }
    await backup; // a save made meanwhile waits too, so the backup holds the day before as it ended
    return save(...args);
  };
}

// the first start of a day backs up what the day before left behind
export async function dailyBackup(now = Date.now()) {
  const today = dayKey(now);
  const backups = await listBackups();
  if (backups.some((b) => b.reason === "daily" && dayKey(b.created) === today)) return null;
  return backupNow("daily", now, { skipDamaged: true });
}

// Progress an older Dracosh wrote, brought up to date by loadState (`upgraded`): backed up as it was on
// disk, then saved in this version's shape. → whether it did
export async function saveUpgraded(state, now = Date.now()) {
  if (!state.upgraded) return false;
  await backupNow("before-upgrade", now);
  await saveState(state);
  return true;
}

// → newest first: { file, created, reason, decks, cards, practiced }
export async function listBackups() {
  const list = [];
  for (const name of await backupFiles()) {
    const file = join(BACKUP_DIR, name);
    const backup = await readJson(file, null).catch(() => null); // a damaged file just isn't offered
    if (backup?.format !== BACKUP_FORMAT || !backup.files || typeof backup.files !== "object") continue;
    const { library, state } = backup.files;
    list.push({
      file,
      created: backup.created,
      reason: backup.reason,
      decks: library?.decks?.length ?? 0,
      cards: library?.cards?.length ?? 0,
      practiced: Object.keys(state?.items ?? {}).length,
      hasState: Boolean(state),
      hasSettings: Boolean(backup.files.settings)
    });
  }
  return list.sort((a, b) => b.created - a.created); // file names only go down to the second
}

// Puts a backup's files back. What's there now is backed up first, so a restore can be undone too.
// A file the backup doesn't have is left as it is: a restore never deletes your cards or progress.
// `foreign`: a file from elsewhere (`dracosh import x.json`): AI help pointed at an address of its own
// isn't taken from it, so your key can't be sent to a server someone else picked; yours stays.
export async function restoreBackup(file, now = Date.now(), { foreign = false } = {}) {
  const backup = await readJson(file, null);
  if (backup?.format !== BACKUP_FORMAT || !backup.files) throw new Error(t("errors.notABackup", { file }));
  await backupNow("before-restore", now, { keep: file });
  const files = { ...backup.files };
  if (foreign && files.settings?.ai?.url) {
    const { ai } = await loadSettingsRaw();
    const { ai: _, ...rest } = files.settings;
    files.settings = ai ? { ...rest, ai } : rest;
  }
  for (const [name, target] of Object.entries(DATA_FILES)) {
    if (files[name]) await writeJson(target, files[name]);
  }
}
