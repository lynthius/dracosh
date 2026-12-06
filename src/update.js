import { readFileSync } from "node:fs";
import { join } from "node:path";
import { t } from "./i18n.js";
import { HOME, readJson, writeJson } from "./store.js";

// A newer version on npm, told in one quiet line at the start of the quiz. Asking npm never holds the
// start up: the quiz shows what the last check found, and asks again in the background, at most once a
// day. Off with NO_UPDATE_NOTIFIER=1 or `"updateCheck": false` in settings.json.

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
export const UPDATE_FILE = join(HOME, "update.json");
const REGISTRY = "https://registry.npmjs.org/dracosh/latest";
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 3_000;

const VERSION_PATTERN = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/; // nothing else gets printed to the terminal
const isVersion = (value) => typeof value === "string" && VERSION_PATTERN.test(value);

// "1.10.0" against "1.9.2" → 1, 0 or -1. A pre-release comes before its release, and its parts compare
// one by one, numbers as numbers ("beta.10" after "beta.2") and below words.
export function compareVersions(a, b) {
  const split = (version) => {
    const dash = String(version).indexOf("-");
    const core = dash < 0 ? String(version) : String(version).slice(0, dash);
    return { parts: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre: dash < 0 ? null : String(version).slice(dash + 1).split(".") };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < 3; i++) if ((x.parts[i] ?? 0) !== (y.parts[i] ?? 0)) return (x.parts[i] ?? 0) > (y.parts[i] ?? 0) ? 1 : -1;
  if (!x.pre || !y.pre) return x.pre === y.pre ? 0 : x.pre ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn) return Number(p) > Number(q) ? 1 : -1;
    if (pn !== qn) return pn ? -1 : 1;
    return p > q ? 1 : -1;
  }
  return 0;
}

// turned off in settings.json or with NO_UPDATE_NOTIFIER (any value, like other tools read it)
export const updatesOff = (settings, env = process.env) => settings.updateCheck === false || Boolean(env.NO_UPDATE_NOTIFIER);

// not where nobody would read it (no terminal, CI) and not when it's been turned off
export const checksForUpdates = (settings, { env = process.env, tty = process.stdout.isTTY } = {}) => !updatesOff(settings, env) && !env.CI && Boolean(tty);

const lastCheck = (file) => readJson(file, null).catch(() => null);

// the newer version the last check found, or null
export async function knownUpdate({ current = VERSION, file = UPDATE_FILE } = {}) {
  const saved = await lastCheck(file);
  return isVersion(saved?.latest) && compareVersions(saved.latest, current) > 0 ? saved.latest : null;
}

// Asks npm for the latest version unless that was done in the last day; a failed check (offline,
// a timeout) waits a day too, and never says anything. `signal` stops it when the quiz is closed.
export async function refreshUpdate({ now = Date.now(), file = UPDATE_FILE, url = REGISTRY, signal } = {}) {
  const saved = await lastCheck(file);
  const checkedAt = Number(saved?.checkedAt);
  if (Number.isFinite(checkedAt) && now >= checkedAt && now - checkedAt < DAY_MS) return;
  let latest = isVersion(saved?.latest) ? saved.latest : null;
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const response = await fetch(url, { headers: { accept: "application/json" }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    const { version } = response.ok ? await response.json() : {};
    if (isVersion(version)) latest = version;
  } catch {
    if (signal?.aborted) return; // closed before npm answered: try again next time
  }
  await writeJson(file, { checkedAt: now, latest }).catch(() => {});
}

// how to get the new version: run through npx, the next run can just ask for the latest
export const howToUpdate = (env = process.env) => (env.npm_command === "exec" ? "npx dracosh@latest" : "npm install -g dracosh");

export const updateLine = (latest, { current = VERSION, env = process.env } = {}) => t("update.available", { latest, current, how: howToUpdate(env) });
