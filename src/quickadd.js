import { rename } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { AiError, keySaved, providerName, PROVIDERS } from "./ai.js";
import { deckKind, quickCard, suggestCard } from "./assist.js";
import { dailyBackup } from "./backup.js";
import { formatLine, gapsOf, parseBack, parseLine } from "./cardline.js";
import { t } from "./i18n.js";
import { frontKey } from "./judge.js";
import { deckLanguages, homeLanguages, isKnown, languageName, learningSide } from "./language.js";
import { cardsOf, findDeck, plainText, sameName } from "./library.js";
import { withFileLock } from "./lock.js";
import { libraryActions } from "./manage.js";
import { notifyOnce } from "./notify.js";
import { HOME, loadLibrary, readJson, writeJson } from "./store.js";
import { missingDeck } from "./words.js";

// Quick add: `dracosh add perro` puts a word into a deck without opening the quiz, its card written by
// AI help. A whole card line ("perro = pies") goes in as it is. Like an import it takes no lock: the
// library is read again right before saving, and a running quiz finds the card at its next question.

export const MAX_WORDS = 6; // more is a sentence: a card is a word or a short phrase
const MAX_LENGTH = 120;
const MAX_INPUT = 10_000; // what's read from standard input at most

// A selection as it comes ("„Perro.", "- perros,") → the word: no quotes, bullets or punctuation around
// it. Letter case stays: the model knows whether the language capitalises it.
export function cleanText(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:[-*•·]|\d+[.)])\s+/, "")
    .replace(/^["'“”„«»‘’‚‹›「」『』¿¡([]+/, "")
    .replace(/["'“”„«»‘’‚‹›「」『』.,;:!?…)\]=]+$/, "")
    .trim();
}

const MAX_UNSPACED = 10; // Chinese, Japanese and Thai write a sentence without spaces
const UNSPACED = /[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff]/;

// → { kind, text }: "line" (a whole card, taken as it is), "word" (a word or short phrase for AI),
// "sentence" (too long to be a card's front), "lines" (several cards: that's an import) or "empty".
// A word or phrase broken over two lines is still one.
export function readText(raw) {
  const lines = String(raw ?? "").split(/\r?\n/).filter((line) => line.trim());
  const text = lines.join(" ").replace(/\s+/g, " ").trim();
  if (lines.length > 1 && lines.some((line) => line.includes(" = "))) return { kind: "lines", text };
  if (text.includes(" = ") || gapsOf(text).length) return { kind: "line", text };
  const word = cleanText(text);
  if (!word) return { kind: "empty", text: "" };
  const long = word.split(" ").length > MAX_WORDS || word.length > MAX_LENGTH || (UNSPACED.test(word) && word.replace(/\s/g, "").length > MAX_UNSPACED);
  return long ? { kind: "sentence", text: word } : { kind: "word", text: word };
}

const refused = (kind) => ["empty", "sentence", "lines"].includes(kind);

// --deck, else the deck picked in /decks, else your first one; never the tour, which isn't yours to fill
export function pickDeck(library, { deck: ref, settings = {} } = {}) {
  if (ref) { // an empty --deck is the default one, as in the quiz
    const deck = findDeck(library, ref);
    if (!deck) throw missingDeck(library, ref);
    if (deck.tour) throw new Error(t("quickAdd.tourDeck", { deck: deck.name }));
    return deck;
  }
  const picked = settings.deck && findDeck(library, settings.deck);
  const deck = picked && !picked.tour ? picked : library.decks.find((d) => !d.tour);
  if (!deck) throw new Error(t("quickAdd.noDeck"));
  return deck;
}

// the deck an add starts on, by name (see pickDeck)
export const startingDeck = async ({ deck, settings } = {}) => pickDeck(await loadLibrary(), { deck, settings }).name;

// How a word becomes a card in this deck. A language deck: the word is in the language you're learning
// (no guessing), its translation in the deck's other language, or yours when that one isn't known yet.
// → { mode: "language", side, learning, home, ... } (`side`: where the learning language goes), or
// { mode: "plain" } for a deck that isn't for a language: the word is the front, AI writes the back.
export function planFor(library, deck, settings = {}) {
  const cards = cardsOf(library, deck.id);
  const languages = deckLanguages(deck, cards);
  const home = homeLanguages({ others: library.decks.filter((d) => d !== deck && d.languages).map((d) => d.languages) });
  let learning = learningSide(languages, deck, home);
  // only a guess (`sure: false`): the language you said you're learning, when the deck has it
  const said = settings.learningLanguage;
  if (learning && !learning.sure && said && [languages.front, languages.back].includes(said)) learning = { side: languages.front === said ? "front" : "back", lang: said, sure: true };
  if (learning) {
    const other = learning.side === "front" ? languages.back : languages.front;
    const own = isKnown(other) ? other : (settings.homeLanguage ?? home[0]?.code);
    if (own && own !== learning.lang) return { mode: "language", side: learning.side, learning: learning.lang, home: own, sure: learning.sure, languages, cards };
  }
  // a deck that tells nothing yet (new, empty), or only that one side is your language: the languages
  // you gave in the welcome, the one you're learning on the side that isn't told
  const { learningLanguage: learn, homeLanguage: own } = settings;
  const known = ["front", "back"].filter((side) => isKnown(languages[side]));
  const blank = !known.length && deckKind({ languages, cards }) === "word";
  const ownSide = known.length === 1 && languages[known[0]] === own ? known[0] : null;
  if ((blank || ownSide) && learn && own && learn !== own) return { mode: "language", side: ownSide ? otherSide(ownSide) : "front", learning: learn, home: own, sure: false, languages, cards };
  return { mode: "plain", languages, cards };
}

const otherSide = (side) => (side === "front" ? "back" : "front");

// a card of the deck that already has this text on that side (case and punctuation don't count)
const onSide = (cards, side, text) => {
  const key = frontKey(text);
  return cards.find((card) => !card.cloze && [card[side]].flat().some((value) => frontKey(value) === key)) ?? null;
};

// The model's card, put the deck's way round. With the word on the back, the front is a translation
// no card of the deck has as its front yet ("stół" may be taken by "el escritorio"); null when all are.
const place = ({ word, translations, example }, side, cards) => {
  if (side === "front") return { front: word, back: translations, example };
  const taken = new Set(cards.map((card) => frontKey(card.front)));
  const front = translations.find((text) => !taken.has(frontKey(text)));
  return front ? { front, back: [word], example } : null;
};

// Words that couldn't get a card yet (no AI help, offline, too slow): kept, so none is lost. /add
// offers them, and a later quick add of the same word takes it off the list.
export const WAITING_FILE = join(HOME, "waiting.json");
const MAX_WAITING = 500;

export async function waitingWords(file = WAITING_FILE) {
  let data = null;
  try {
    data = await readJson(file, null);
  } catch {
    await rename(file, `${file}.damaged-${Date.now()}`).catch(() => {}); // kept for a look, never written over
  }
  return Array.isArray(data?.words) ? data.words.filter((word) => typeof word?.text === "string" && word.text && typeof word.deck === "string") : [];
}

// a word kept with no deck ("": the library couldn't be read) waits for whichever deck /add is in
export const waitsFor = (word, deck) => !word.deck || !deck || sameName(word.deck, deck);
const same = (a, b) => waitsFor(a, b.deck) && frontKey(a.text) === frontKey(b.text);

// both under the list's lock: two Quick Actions at once each keep their word
export const keepWaiting = ({ text, deck }, { file = WAITING_FILE, now = Date.now() } = {}) =>
  withFileLock(file, async () => {
    const words = await waitingWords(file);
    if (!words.some((word) => same(word, { text, deck }))) words.push({ text, deck, at: now });
    await writeJson(file, { words: words.slice(-MAX_WAITING) });
  });

export const doneWaiting = ({ text, deck }, { file = WAITING_FILE } = {}) =>
  withFileLock(file, async () => {
    const words = await waitingWords(file);
    const left = words.filter((word) => !same(word, { text, deck }));
    if (left.length !== words.length) await writeJson(file, { words: left });
  });

// What `raw` is and where it goes, before AI is asked: the terminal shows the deck and the direction
// meanwhile. `deck`: a name (--deck, or the one picked with ←/→). →
//   { status: "ready", kind: "word" | "line", text, deck, plan }   (plan: see planFor; null for a line)
//   { status: "refused", why: "empty" | "sentence" | "lines" }
export async function prepare(raw, { deck: ref, settings = {} } = {}) {
  const { kind, text } = readText(raw);
  if (refused(kind)) return { status: "refused", why: kind };
  const library = await loadLibrary();
  const deck = pickDeck(library, { deck: ref, settings });
  return { status: "ready", kind, text, deck: deck.name, plan: kind === "word" ? planFor(library, deck, settings) : null };
}

// The card for a prepared text, not saved yet: what the terminal shows before enter. `flip`: the text
// is in your own language, so AI writes the word you're learning. →
//   { status: "draft", deck, text, fields, suggested, plan }   a card to keep (suggested: as AI wrote it)
//   { status: "duplicate", deck, text, card, plan }            the deck has it already
//   { status: "noCard", deck, text, plan, tried?, error?, notLanguage? }   AI help is off, failed or said
//     nothing usable; `notLanguage`: the language (a code) it says the text isn't in
export async function draftFrom(ready, { settings = {}, flip = false, signal, timeoutMs } = {}) {
  const { text, deck, plan } = ready;
  if (ready.kind === "line") return { status: "draft", deck, text, fields: parseLine(text), suggested: null, plan: null };
  const language = plan.mode === "language";
  const textSide = !language ? "front" : flip ? otherSide(plan.side) : plan.side;
  const there = onSide(plan.cards, textSide, text);
  if (there) return { status: "duplicate", deck, text, card: there, plan };
  if (!settings.ai) return { status: "noCard", deck, text, plan };

  let fields = null;
  try {
    if (language) {
      const from = flip ? plan.home : plan.learning;
      const card = await quickCard(settings.ai, { text, from, learning: plan.learning, home: plan.home, languages: plan.languages, cards: plan.cards, signal, timeoutMs });
      if (card?.notLanguage) return { status: "noCard", deck, text, plan, tried: true, notLanguage: from };
      if (card) {
        const again = onSide(plan.cards, plan.side, card.word); // "perro" came back as "el perro"
        if (again) return { status: "duplicate", deck, text, card: again, plan };
        fields = place(card, plan.side, plan.cards); // null: every translation is already some card's front
      }
    } else {
      const card = await suggestCard(settings.ai, { front: text, languages: plan.languages, cards: plan.cards, signal, timeoutMs });
      if (card) fields = { front: text, back: card.back, example: card.example };
    }
  } catch (err) {
    if (signal?.aborted || !(err instanceof AiError)) throw err;
    return { status: "noCard", deck, text, plan, tried: true, error: err };
  }
  if (!fields) return { status: "noCard", deck, text, plan, tried: true };
  return { status: "draft", deck, text, fields, suggested: fields, plan };
}

// both steps at once
export async function draftCard(raw, options = {}) {
  const ready = await prepare(raw, options);
  return ready.status === "ready" ? draftFrom(ready, options) : ready;
}

// A card from what you typed when there was no card from AI: `typed` is the other side ("pies; psiak
// // example"), put where the deck has it. `flip`: the text was in your own language.
export function typedCard({ text, plan }, typed, { flip = false } = {}) {
  const { back, example } = parseBack(typed);
  if (!back.length) return null;
  const textSide = plan?.mode !== "language" ? "front" : flip ? otherSide(plan.side) : plan.side;
  return textSide === "front" ? { front: text, back, example } : { front: back[0], back: [text], example };
}

const sameCard = (a, b) => a.front === b.front && a.back.join("\n") === b.back.join("\n") && (a.example ?? "") === (b.example ?? "");

// A draft into its deck (the library read fresh) → { status: "added", deck, card } or "duplicate".
// `fields`: the card as edited in the dialog; it keeps AI's ✦ only when nothing was changed.
export async function keepDraft(draft, { actions = libraryActions(), fields = draft.fields } = {}) {
  const ai = Boolean(draft.suggested) && sameCard(fields, draft.suggested);
  const { card, duplicate } = await actions.addCardTo(draft.deck, { ...fields, ai });
  await doneWaiting({ text: draft.text, deck: draft.deck }).catch(() => {});
  if (!card) return { status: "duplicate", deck: draft.deck, card: duplicate };
  return { status: "added", deck: draft.deck, card };
}

// No questions asked: the draft is kept, and a word with no card waits. → the outcome:
// added, duplicate, waiting (with `error` when AI help failed, `notLanguage` when it says the word isn't
// in the language you're learning) or refused
export async function quickAdd(raw, options = {}) {
  const draft = await draftCard(raw, options);
  const wait = async (error = draft.error ?? null) => {
    await keepWaiting({ text: draft.text, deck: draft.deck });
    return { status: "waiting", deck: draft.deck, text: draft.text, tried: Boolean(draft.tried || error), error, ...(draft.notLanguage && { notLanguage: draft.notLanguage }) };
  };
  if (draft.status === "draft") {
    try {
      return await keepDraft(draft, options);
    } catch (err) {
      if (!draft.plan) throw err; // a card line you wrote yourself: what's wrong with it is said
      return wait(err); // a card AI wrote that can't be added (an answer starting with "/"): the word waits
    }
  }
  if (draft.status === "duplicate") await doneWaiting({ text: draft.text, deck: draft.deck }).catch(() => {});
  if (draft.status === "noCard") return wait();
  return draft;
}

const cardText = (card) => formatLine({ front: card.front, back: card.back, cloze: card.cloze });

// the outcome in one line: printed, and the notification's text
export function describeOutcome(outcome) {
  if (outcome.status === "added") return t("quickAdd.added", { deck: outcome.deck, card: cardText(outcome.card) });
  if (outcome.status === "duplicate") return t("quickAdd.duplicate", { deck: outcome.deck, card: cardText(outcome.card) });
  if (outcome.status === "waiting" && outcome.notLanguage) return t("quickAdd.waitingLanguage", { text: outcome.text, deck: outcome.deck, language: languageName(outcome.notLanguage) });
  if (outcome.status === "waiting") return t(outcome.tried ? "quickAdd.waiting" : "quickAdd.waitingNoAi", { text: outcome.text, deck: outcome.deck });
  return t({ sentence: "quickAdd.sentence", lines: "quickAdd.lines" }[outcome.why] ?? "quickAdd.empty");
}

// Standard input up to its end; a launcher that leaves it open and sends nothing isn't waited on for long
const QUIET_INPUT_MS = 2_000;
function readInput(stream) {
  return new Promise((resolve, reject) => {
    let text = "";
    const done = () => {
      clearTimeout(idle);
      stream.off("data", data);
      stream.off("end", done);
      stream.off("error", reject);
      stream.pause?.();
      resolve(text);
    };
    let idle = setTimeout(done, QUIET_INPUT_MS);
    const data = (chunk) => {
      clearTimeout(idle);
      idle = setTimeout(done, QUIET_INPUT_MS);
      text += chunk;
      if (text.length > MAX_INPUT) done();
    };
    stream.setEncoding?.("utf8");
    stream.on("data", data);
    stream.on("end", done);
    stream.on("error", reject);
  });
}

// `dracosh add <text>`, or the text on standard input. Without a terminal to show it (a Quick Action),
// the outcome is a desktop notification too. Exit code: 0 added, 2 nothing added, 1 an error.
// `settings`: the settings, or a function that loads them (a damaged file is then told like any error).
// `dialog(text, deck, settings)`: the terminal's screen (src/ui/QuickAdd.js), when there's a terminal to
// answer it → { added: [outcomes], error? }
// this node as your PATH names it ("/opt/homebrew/bin/node"), so the line outlives an upgrade that
// moves the versioned file it points to
export function stableNode(node = process.execPath, path = process.env.PATH ?? "") {
  const real = (file) => {
    try {
      return realpathSync(file);
    } catch {
      return null;
    }
  };
  const target = real(node);
  const named = path.split(delimiter).filter((dir) => isAbsolute(dir)).map((dir) => join(dir, process.platform === "win32" ? "node.exe" : "node"));
  return named.find((file) => target && real(file) === target) ?? node;
}

const quote = (text) => `'${String(text).replace(/'/g, "'\\''")}'`;

// `dracosh add --hotkey`: the command for a keyboard shortcut that adds the selected text, with full
// paths (a shortcut runs without your shell's PATH), the steps to set it up, and what would stop it from
// working → lines to print.
// `script`: this cli.js; `env`: for DRACOSH_HOME, which the shortcut wouldn't see either.
export async function hotkeyLines({ deck, settings, script, node = stableNode(), platform = process.platform, env = process.env }) {
  if (platform === "win32") return [t("quickAdd.hotkey.windows")];
  const named = deck ? await startingDeck({ deck, settings }) : null; // a deck that isn't there fails now, not in the shortcut
  const home = env.DRACOSH_HOME ? `DRACOSH_HOME=${quote(resolve(env.DRACOSH_HOME))} ` : "";
  const more = named ? [] : ["", t("quickAdd.hotkey.perDeck")];
  const command = `${home}${quote(node)} ${quote(script)} add -y${named ? ` --deck=${quote(named)}` : ""}`;
  // on Wayland the selection is read with wl-paste (wl-clipboard), on X with xclip
  const paste = env.WAYLAND_DISPLAY ? "wl-paste -p -n" : "xclip -o";
  // Shortcuts shows its own "finished with an error" for any exit code but 0, on top of Dracosh's own
  // notification that already says what happened (already there, kept waiting)
  const lines =
    platform === "darwin"
      ? [t("quickAdd.hotkey.mac", { command: `${command} || true` }), ...more]
      : platform === "linux"
        ? [t("quickAdd.hotkey.linux", { tool: paste.split(" ")[0], command: `sh -c ${quote(`${paste} | ${command}`)}` }), ...more]
        : [t("quickAdd.hotkey.anywhere"), "", `  ${command}`];
  const notes = [];
  if (/[\\/](_npx|dlx)[\\/]|[\\/]bunx-/.test(script)) notes.push(t("quickAdd.hotkey.npx"));
  const ai = settings.ai;
  const provider = PROVIDERS[ai?.provider];
  // a key the model needs, or one you gave it only in the environment, which a shortcut doesn't see
  const needsKey = provider && (provider.needsKey || Boolean(provider.keyEnv && env[provider.keyEnv]?.trim()));
  if (!ai) notes.push(t("quickAdd.hotkey.noAi"));
  else if (needsKey && !(await keySaved(ai.provider, ai.url))) notes.push(t("quickAdd.hotkey.key", { provider: providerName(ai.provider) }));
  return notes.length ? [...lines, "", ...notes] : lines;
}

export async function runQuickAdd(args, { deck } = {}, settings = {}, { stdin = process.stdin, stdout = process.stdout, notify = notifyOnce, dialog = null } = {}) {
  const watched = Boolean(stdout.isTTY);
  try {
    if (typeof settings === "function") settings = await settings();
    if (dialog) {
      const { kind } = readText(args.join(" "));
      if (args.length && refused(kind)) {
        console.log(describeOutcome({ status: "refused", why: kind }));
        process.exitCode = 2;
        return;
      }
      await dailyBackup().catch(() => {});
      const { added = [], error } = (await dialog(args.join(" "), deck, settings)) ?? {};
      if (error) throw error;
      for (const outcome of added) console.log(describeOutcome(outcome));
      if (!added.length) console.log(t("quickAdd.cancelled"));
      process.exitCode = added.length ? 0 : 2;
      return;
    }
    const raw = args.length ? args.join(" ") : stdin.isTTY ? "" : await readInput(stdin);
    const { kind } = readText(raw);
    let outcome;
    if (refused(kind)) outcome = { status: "refused", why: kind };
    else {
      await dailyBackup().catch(() => {}); // for whoever only ever adds this way; once a day, like the quiz's
      // nobody waits on a slow model from a Quick Action: the word is kept for later instead
      const local = settings.ai && PROVIDERS[settings.ai.provider]?.local;
      outcome = await quickAdd(raw, { deck, settings, timeoutMs: watched ? undefined : local ? 45_000 : 15_000 }).catch(async (err) => {
        // a damaged library is said as it is; a word waits for /add once it's restored
        if (err.damaged && kind === "word") await keepWaiting({ text: readText(raw).text, deck: deck ?? settings.deck ?? "" }).catch(() => {});
        throw err;
      });
    }
    const line = describeOutcome(outcome);
    console.log(line);
    if (outcome.error && watched) console.error(plainText(outcome.error.message));
    if (!watched) await notify(line);
    process.exitCode = outcome.status === "added" ? 0 : 2;
  } catch (err) {
    if (!watched) await notify(err.message);
    throw err;
  }
}
