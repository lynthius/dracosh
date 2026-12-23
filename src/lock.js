import { t } from "./i18n.js";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdir, open, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { HOME } from "./store.js";

// One quiz at a time per data folder: each window keeps the progress in memory and saves all of it,
// so two windows would overwrite each other's answers. The lock file holds the running window's pid.
const LOCK_FILE = join(HOME, "dracosh.lock");

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM"; // running, but someone else's process
  }
};

const readPid = () => {
  try {
    return Number(JSON.parse(readFileSync(LOCK_FILE, "utf8")).pid) || null;
  } catch {
    return null; // no lock, or an unreadable one
  }
};

// the pid of a Dracosh quiz running on this data folder, or null
export function runningPid() {
  const pid = readPid();
  return pid && pid !== process.pid && alive(pid) ? pid : null; // a lock left by a crash doesn't count
}

export const ALREADY_RUNNING = (pid) => t("errors.alreadyRunning", { pid });

// → a release function; throws when another quiz holds the lock. The lock file is created exclusively
// ("wx"), so of two windows started at the same moment only one gets it; a stale one is replaced once.
export function acquireLock() {
  mkdirSync(HOME, { recursive: true });
  const lock = JSON.stringify({ pid: process.pid, since: new Date().toISOString() });
  for (let attempt = 0; ; attempt++) {
    try {
      writeFileSync(LOCK_FILE, lock, { flag: "wx" });
      break;
    } catch (err) {
      if (err.code !== "EEXIST" || attempt > 0) throw err.code === "EEXIST" ? new Error(ALREADY_RUNNING(runningPid() ?? "?")) : err;
      const pid = runningPid();
      if (pid) throw new Error(ALREADY_RUNNING(pid));
      rmSync(LOCK_FILE, { force: true }); // left behind by a window that crashed
    }
  }
  // Two windows that both found the same stale lock may each have removed it and written their own:
  // after a moment only one of them is still in the file, and the other one stops here.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
  if (readPid() !== process.pid) throw new Error(ALREADY_RUNNING(readPid() ?? "?"));
  const release = () => {
    try {
      if (Number(JSON.parse(readFileSync(LOCK_FILE, "utf8")).pid) === process.pid) rmSync(LOCK_FILE);
    } catch {}
  };
  process.on("exit", release);
  // with the lock held no other window writes here: temp files left by a crash can go
  for (const name of readdirSync(HOME)) if (/^(library|state|settings|keys|waiting)\.json\.\d+\.tmp$/.test(name)) rmSync(join(HOME, name), { force: true });
  return release;
}

// For work only one Dracosh process should do at a time: → a release function, or null when another one
// is at it. A lock left by a process that's gone doesn't count, nor a very old one (its pid may be another
// program's by now).
const TRY_STALE_MS = 15 * 60_000;
export function tryLock(file) {
  mkdirSync(dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, String(process.pid), { flag: "wx" });
      return () => rmSync(file, { force: true });
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      let pid = 0;
      let age = 0;
      try {
        pid = Number(readFileSync(file, "utf8"));
        age = Date.now() - statSync(file).mtimeMs;
      } catch {}
      if (pid && age < TRY_STALE_MS && alive(pid)) return null;
      rmSync(file, { force: true });
    }
  }
  return null;
}

// A short lock around reading, changing and saving one file, for the Dracosh processes that write
// it at once (the quiz's /add, `dracosh add` from a Quick Action, an import): without it the second
// save would leave out the first one's change. A lock left by a crash goes stale; one held too long
// isn't waited on forever, the change then goes ahead as before.
const LOCK_WAIT_MS = 10_000;
const LOCK_STALE_MS = 30_000;
export async function withFileLock(file, change) {
  const lock = `${file}.lock`;
  const started = Date.now();
  let held = false;
  await mkdir(dirname(lock), { recursive: true });
  while (!held && Date.now() - started < LOCK_WAIT_MS) {
    try {
      await (await open(lock, "wx")).close();
      held = true;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      const since = await stat(lock).then((info) => Date.now() - info.mtimeMs, () => 0);
      if (since > LOCK_STALE_MS) await rm(lock, { force: true });
      else await new Promise((resolve) => setTimeout(resolve, 15 + Math.random() * 35));
    }
  }
  try {
    return await change();
  } finally {
    if (held) await rm(lock, { force: true });
  }
}
