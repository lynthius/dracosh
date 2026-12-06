import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { dirname, join } from "node:path";
import { aiLabel, listModels } from "./ai.js";
import { t } from "./i18n.js";
import { findNotifier } from "./notify.js";
import { findPlayers } from "./player.js";
import { findSpeech } from "./speech.js";
import { DATA_FILES, HOME, loadLibrary, loadState, readJson } from "./store.js";
import { howToUpdate, knownUpdate, updatesOff, VERSION } from "./update.js";
import { findVoiceKey, listVoices, voiceLabel } from "./voice.js";

// `dracosh doctor`: what works on this computer and what to do about what doesn't. Each check is
// { status, label, detail, safe }: ok, warn (works, could be better), fail (needs fixing) or off (not
// set up); `safe` is the detail with nothing personal in it (no paths, addresses, names or what a
// server said), for a bug report.
// Online checks only list models or voices: free, and they prove the key and the address.

const NEEDED = [22, 15];
const newEnough = (version) => {
  const [major, minor] = version.split(".").map(Number);
  return major > NEEDED[0] || (major === NEEDED[0] && minor >= NEEDED[1]);
};

const exists = (path) => access(path).then(() => true, () => false);
const writable = (path) => access(path, constants.W_OK).then(() => true, () => false);

// the first folder on the way up that's there: where a data folder not made yet would go
async function nearest(path) {
  while (!(await exists(path)) && dirname(path) !== path) path = dirname(path);
  return path;
}

// platform, has (what's on PATH), env, node, home and online (listModels, listVoices, findVoiceKey):
// given by tests
export async function checkAll(settings, { platform = process.platform, has, env = process.env, node = process.versions.node, home = HOME, online = {} } = {}) {
  const found = { platform, env, ...(has && { has }) };
  const models = online.listModels ?? listModels;
  const voices = online.listVoices ?? listVoices;
  const voiceKey = online.findVoiceKey ?? findVoiceKey;
  const checks = [];
  const add = (status, label, detail, safe = detail) => checks.push({ status, label, detail, safe });

  const latest = updatesOff(settings, env) ? null : await knownUpdate({ file: join(home, "update.json") }); // what the quiz last found; doctor asks nobody
  if (latest) add("warn", "Dracosh", t("cli.doctor.update", { latest, current: VERSION, how: howToUpdate(env) }), `${latest} is out, ${VERSION} installed`);
  add(newEnough(node) ? "ok" : "fail", "Node", newEnough(node) ? node : t("cli.doctor.nodeOld", { version: node, needed: NEEDED.join(".") }));

  const data = t("cli.doctor.data");
  if (!(await exists(home))) {
    const canMake = await writable(await nearest(home));
    add(canMake ? "ok" : "fail", data, t(canMake ? "cli.doctor.dataNew" : "cli.doctor.dataReadOnly", { home }), canMake ? "not created yet" : "can't be written to");
  } else if (!(await writable(home))) add("fail", data, t("cli.doctor.dataReadOnly", { home }), "can't be written to");
  else {
    try {
      // settings read as they are: the app quietly falls back to the defaults when they're damaged
      await Promise.all([loadLibrary(), loadState(), readJson(DATA_FILES.settings, {})]);
      add("ok", data, home, "readable");
    } catch (err) {
      add("fail", data, err.message, err.damaged ? "a file is damaged" : "a file can't be read");
    }
  }

  const sound = t("settings.rows.sound.label");
  const players = findPlayers(found);
  if (platform === "win32") add("off", sound, t("cli.doctor.noSoundWindows"));
  else if (players.length) add(settings.sound ? "ok" : "off", sound, settings.sound ? players.join(", ") : t("settings.off"));
  else add(settings.sound ? "fail" : "off", sound, t("cli.doctor.noPlayer"));

  const notifier = findNotifier(found);
  const overSsh = Boolean(env.SSH_CONNECTION || env.SSH_TTY); // the bell is the right thing there
  const bellOnly = notifier === "bell" && platform !== "win32" && platform !== "darwin" && !overSsh;
  add(bellOnly ? "warn" : "ok", t("cli.doctor.notifications"), t(`cli.doctor.notifier.${bellOnly ? "bellLinux" : notifier}`));

  if (platform !== "win32") {
    const speak = t("settings.rows.speak.label");
    const speech = findSpeech(found);
    if (!settings.speak) add("off", speak, t("settings.off"));
    else if (speech) add("ok", speak, speech);
    else add(settings.voice ? "warn" : "fail", speak, t("cli.doctor.noSpeech"));

    if (settings.speak && settings.voice) {
      const label = t("settings.rows.voice.label");
      const name = voiceLabel(settings.voice);
      if (!findPlayers({ ...found, mp3: true }).length) add("fail", label, t("cli.doctor.noMp3Player", { voice: name }), "ElevenLabs: no player for mp3");
      else {
        try {
          const key = (await voiceKey())?.key ?? null;
          const list = await voices({ key, url: settings.voice.url });
          // a voice's name is often the person it was cloned from: never in a report
          if (list.some((voice) => voice.id === settings.voice.id)) add("ok", label, name, "ElevenLabs");
          else add("fail", label, t("voice.errors.noVoice"), "ElevenLabs: noVoice");
        } catch (err) {
          add("fail", label, err.message, `ElevenLabs: ${err.code ?? "failed"}`);
        }
      }
    }
  }

  const aiRow = t("settings.rows.ai.label");
  if (!settings.ai) add("off", aiRow, t("settings.off"));
  else {
    try {
      const names = await models(settings.ai);
      // a server that lists nothing (some don't) isn't held against the model; a short name stands for
      // its dated versions ("claude-x" for "claude-x-20260101")
      const { model } = settings.ai;
      // the provider only: a model's name can carry an account's ("ft:…:acme:…"), a message its address
      const provider = settings.ai.provider;
      if (!names.length || names.some((name) => name === model || name.startsWith(`${model}-`))) add("ok", aiRow, aiLabel(settings.ai), provider);
      else add("warn", aiRow, t("cli.doctor.aiNoModel", { label: aiLabel(settings.ai), model: settings.ai.model }), `${provider}: model not listed`);
    } catch (err) {
      add("fail", aiRow, err.message, `${settings.ai.provider}: ${err.code ?? "failed"}`);
    }
  }
  return checks;
}

const MARKS = { ok: "✓", warn: "!", fail: "✗", off: "–" };

// safe: each line's detail with nothing personal in it (for `dracosh bug`)
export function report(checks, { safe = false } = {}) {
  const width = Math.max(...checks.map((check) => check.label.length));
  const lines = checks.map((check) => `  ${MARKS[check.status]} ${check.label.padEnd(width)}  ${safe ? (check.safe ?? check.detail) : check.detail}`);
  const problems = checks.filter((check) => check.status === "fail").length;
  return [t("cli.doctor.title"), "", ...lines, "", problems ? t("cli.doctor.problems", { count: problems }) : t("cli.doctor.allGood")].join("\n");
}
