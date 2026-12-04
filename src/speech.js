import { execFile } from "node:child_process";
import { onPath } from "./player.js";

// The system's own voices: `say` on macOS, `espeak-ng` on Linux; none on Windows. Each one writes the
// word to an audio file, which the app then plays like its sounds, so it follows the volume and can be
// cut off. voiceFor(lang): the best voice for a language, or null; render(voice, words, file, volume,
// done): the running process, so it can be stopped. Voices are read once, when the first word is spoken.

// the region most learners mean (English from the US or Britain, not India; Chinese from the mainland)
const REGIONS = { en: ["US", "GB"], zh: ["CN", "TW"], pt: ["PT", "BR"], es: ["ES", "MX"], fr: ["FR"], de: ["DE"], nl: ["NL"] };
const NORWEGIAN = { no: "nb", nn: "nb" }; // both systems read Norwegian as Bokmål

const listOnce = (command, args, parse, run) => {
  let voices = null;
  return () =>
    (voices ??= new Promise((resolve) => run(command, args, (err, out) => resolve(err ? [] : parse(String(out))))));
};

// macOS: `say -v ?` lists "Name   pl_PL    # sample"; the novelty voices are left out, and a premium or
// enhanced voice comes before a plain named one
const NOVELTY = new Set(["Albert", "Bad News", "Bahh", "Bells", "Boing", "Bubbles", "Cellos", "Good News", "Jester", "Organ", "Superstar", "Trinoids", "Whisper", "Wobble", "Zarvox", "Fred", "Junior", "Kathy", "Ralph", "Grandma", "Grandpa", "Rocko"]);
export const parseSay = (out) =>
  out.split("\n").map((line) => line.match(/^(.+?)\s+([a-z]{2,3})_([A-Za-z0-9]+)\s+#/)).filter(Boolean).map(([, name, lang, region]) => ({ name: name.trim(), lang, region }));
const sayRank = (voice) => {
  const regions = REGIONS[voice.lang] ?? [];
  const region = regions.includes(voice.region) ? regions.indexOf(voice.region) : regions.length;
  const quality = /\((Premium|Enhanced)\)/.test(voice.name) ? 0 : /\(/.test(voice.name) ? 2 : 1;
  return region * 10 + quality;
};

// Linux: `espeak-ng --voices` lists " 5  en-us   --/M   English_(America)   gmw/en-US ..."; the
// language column is what -v takes. Chinese is "cmn" there, and a plain code beats an odd variant.
const ESPEAK_CODE = { ...NORWEGIAN, zh: "cmn" };
export const parseEspeak = (out) =>
  out.split("\n").slice(1).map((line) => line.trim().split(/\s+/)[1]).filter(Boolean).map((code) => {
    const [lang, region = ""] = code.split("-");
    return { name: code, lang, region: region.toUpperCase(), plain: !code.includes("-") || /^[a-z]+-[a-z]{2,3}$/.test(code) };
  });
const espeakRank = (voice) => {
  const regions = REGIONS[voice.lang === "cmn" ? "zh" : voice.lang] ?? [];
  // a voice with no region is the language's main one ("pt" is Portugal's, "es" Spain's)
  const region = !voice.region ? 0 : regions.includes(voice.region) ? regions.indexOf(voice.region) : regions.length;
  return region * 10 + (voice.plain ? 0 : 1);
};

const SYSTEMS = {
  say: {
    ext: "aiff",
    list: (run) => listOnce("say", ["-v", "?"], parseSay, run),
    pick: (voices, lang) => voices.filter((voice) => voice.lang === (NORWEGIAN[lang] ?? lang) && !NOVELTY.has(voice.name)).sort((a, b) => sayRank(a) - sayRank(b))[0]?.name ?? null,
    // say's own volume is ignored by today's voices: the player sets it
    render: (run, voice, words, file, done) => run("say", ["-v", voice, "-o", file, "--", words], done),
    playVolume: (volume) => volume
  },
  "espeak-ng": {
    ext: "wav",
    list: (run) => listOnce("espeak-ng", ["--voices"], parseEspeak, run),
    pick: (voices, lang) => voices.filter((voice) => voice.lang === (ESPEAK_CODE[lang] ?? lang)).sort((a, b) => espeakRank(a) - espeakRank(b))[0]?.name ?? null,
    // the volume goes into the file (-a, 100 is normal), so any player can play it as it is
    render: (run, voice, words, file, done, volume) => run("espeak-ng", ["-v", voice, "-a", String(Math.round(volume * 100)), "-w", file, "--", words], done),
    playVolume: () => 1
  }
};

export function findSpeech({ platform = process.platform, has = onPath } = {}) {
  if (platform === "win32") return null;
  const name = platform === "darwin" ? "say" : "espeak-ng";
  return has(name) ? name : null;
}

// null where the system has no voices
export function createSpeech({ name = findSpeech(), run = execFile } = {}) {
  const system = SYSTEMS[name];
  if (!system) return null;
  const voices = system.list(run);
  return {
    ext: system.ext,
    voiceFor: async (lang) => system.pick(await voices(), lang),
    render: (voice, words, file, volume, done) => system.render(run, voice, words, file, done, volume),
    playVolume: system.playVolume
  };
}
