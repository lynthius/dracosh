import { t } from "./i18n.js";
import { randomBytes } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import { frontKey } from "./judge.js";
import { gapsOf } from "./cardline.js";

// The card library: decks and their cards. Pure functions over a plain object; saving is the caller's job.
//
// Progress (state.items) is keyed by `${card.id}:${direction}`. Cards that came from Anki use the Anki
// note id as their id, so progress recorded by 0.1.0 (keyed by note id) carries over unchanged.
// New cards get a "c"-prefixed id, which can never collide with Anki's numeric ids.

// 2: cloze cards, whose back may be empty (an older Dracosh would call such a library damaged)
export const LIBRARY_VERSION = 2;

// Older libraries carry a card type on each deck; every card is front = back now, so it's only kept.
export const CARD_TYPES = ["translation", "definition", "qa"];

// What a deck is for, when you've said it (`kind`): a language, or terms and their definitions; without it
// the cards tell
export const DECK_KINDS = ["language", "terms"];

// How a deck is asked: front → back, back → front, or both. Picked after its first card.
export const DIRECTIONS = ["forward", "backward", "both"];

// the sides of a card typed as an answer in the quiz: in the quiz "/" opens the commands, so neither
// may start with it. A cloze card is asked by its gaps, whatever the deck's direction.
export const typedSides = (deck) => (deck.directions === "forward" ? ["back"] : deck.directions === "backward" ? ["front"] : ["front", "back"]);

export const MAX_DECK_NAME = 40; // it has to fit the card's border and the header

export const emptyLibrary = () => ({ version: LIBRARY_VERSION, decks: [], cards: [] });

export const newId = (prefix) => `${prefix}${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;

export const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// card text and deck names never carry control characters: an escape sequence from a shared deck or
// a model's answer could clear the screen, change the title or write the clipboard when it's shown
// (whole sequences first, so "\x1b[31mred" is "red", then any control character left)
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
export const plainText = (value) => stripVTControlCharacters(String(value ?? "")).replace(CONTROL, "");
const plainCard = (card) => ({ ...card, front: plainText(card.front), back: card.back.map(plainText), ...(isText(card.example) && { example: plainText(card.example) }), ...(Array.isArray(card.tags) && { tags: card.tags.map(plainText) }) });

function cleanList(values) {
  const list = (Array.isArray(values) ? values : [values]).map((v) => plainText(v).trim()).filter(Boolean);
  return [...new Set(list)];
}

const isText = (value) => typeof value === "string";
const filled = (value) => isText(value) && value.trim() !== "";
const validDeck = (deck) => deck && isText(deck.id) && filled(deck.name); // odd languages are tidied below
// a cloze card's answers are its gaps, so its back (shown as a hint) may be empty
const validCard = (card) =>
  card && isText(card.id) && isText(card.deckId) && filled(card.front) && Array.isArray(card.back) && (card.cloze ? gapsOf(card.front).length > 0 : card.back.length > 0) && card.back.every(filled);
const broken = (why) => Object.assign(new Error(why), { damaged: true });

// → the library in its current shape (undefined: there's none yet). Throws on a file written by a newer
// Dracosh, so it's never overwritten, and on one that isn't a library, so nothing is lost by saving over it.
export function upgradeLibrary(raw) {
  if (raw === undefined) return emptyLibrary();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw broken(t("errors.why.notLibrary"));
  if (raw.version > LIBRARY_VERSION) {
    throw new Error(t("errors.newerLibrary", { format: raw.version }));
  }
  const decks = raw.decks ?? [];
  const cards = raw.cards ?? [];
  if (!Array.isArray(decks) || !decks.every(validDeck)) throw broken(t("errors.why.deck"));
  if (!Array.isArray(cards) || !cards.every(validCard)) throw broken(t("errors.why.card"));
  const deckIds = new Set(decks.map((deck) => deck.id));
  if (!cards.every((card) => deckIds.has(card.deckId))) throw broken(t("errors.why.cardDeck"));
  if (new Set(cards.map((card) => card.id)).size !== cards.length) throw broken(t("errors.why.cardIds"));
  // languages edited by hand ("EN", "pt-BR", "english") are tidied, or left to be guessed again
  const tidy = (languages) => {
    try {
      if (!languages || typeof languages !== "object") return null;
      return cleanLanguages({ front: String(languages.front).split(/[-_]/)[0], back: String(languages.back).split(/[-_]/)[0] });
    } catch {
      return null;
    }
  };
  const trash = cleanTrash(raw.trash).map((entry) => ({ ...entry, deck: { ...entry.deck, name: plainText(entry.deck.name) }, cards: entry.cards.map(plainCard) }));
  // a library saved before control characters were kept out, or a backup from elsewhere
  return { version: LIBRARY_VERSION, decks: decks.map((deck) => ({ ...deck, name: plainText(deck.name), languages: tidy(deck.languages) })), cards: cards.map(plainCard), ...(trash.length && { trash }) };
}

// The trash: decks and cards deleted in the last TRASH_DAYS, each with their progress, so they can come
// back whole (/trash). A deck's entry holds the deck and all its cards; deleted cards (`kind: "cards"`)
// hold the deck they were in, as it was, to go back into. An entry that doesn't hold a deck and its cards is dropped: there'd be
// nothing to bring back.
export const TRASH_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
function cleanTrash(trash) {
  if (!Array.isArray(trash)) return [];
  const object = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
  return trash
    .filter((entry) => entry && isText(entry.id) && Number.isFinite(entry.deletedAt) && validDeck(entry.deck) && Array.isArray(entry.cards) && entry.cards.every(validCard))
    .map((entry) => {
      // progress edited into something odd comes back as none, not as garbage in the quiz's state
      const progress = object(entry.progress);
      return { ...entry, progress: { items: object(progress.items), accepted: object(progress.accepted), dormant: Array.isArray(progress.dormant) ? progress.dormant.filter(isText) : [] } };
    });
}

// a deck into the trash, with its cards and their `progress` (as the session gave it) → the entry
export function trashDeck(library, deckId, { progress = {}, now = Date.now() } = {}) {
  const deck = library.decks.find((d) => d.id === deckId);
  if (!deck) throw new Error("That deck doesn't exist.");
  const cards = cardsOf(library, deckId);
  removeDeck(library, deckId);
  const entry = { id: newId("t"), deletedAt: now, deck, cards, progress };
  library.trash = [...(library.trash ?? []), entry];
  return entry;
}

// cards of one deck into the trash, with their `progress` → the entry
export function trashCards(library, cardIds, { progress = {}, now = Date.now() } = {}) {
  const ids = new Set(cardIds);
  const cards = library.cards.filter((card) => ids.has(card.id));
  if (!cards.length) throw new Error("Those cards don't exist.");
  const deck = library.decks.find((d) => d.id === cards[0].deckId);
  if (cards.some((card) => card.deckId !== deck.id)) throw new Error("Cards of one deck at a time.");
  library.cards = library.cards.filter((card) => !ids.has(card.id));
  const entry = { id: newId("t"), kind: "cards", deletedAt: now, deck: { ...deck }, cards, progress };
  library.trash = [...(library.trash ?? []), entry];
  return entry;
}

// Cards into another deck, their progress with them; one whose front is in that deck already stays
// → { moved, duplicates }: card ids
export function moveCards(library, cardIds, toDeckId) {
  const target = library.decks.find((d) => d.id === toDeckId);
  if (!target) throw new Error("That deck doesn't exist.");
  const index = frontIndex(library, toDeckId);
  const moved = [];
  const duplicates = [];
  for (const card of library.cards.filter((each) => cardIds.includes(each.id) && each.deckId !== toDeckId)) {
    if (index.has(frontKey(card.front))) {
      duplicates.push(card.id);
      continue;
    }
    card.deckId = toDeckId;
    index.set(frontKey(card.front), card);
    moved.push(card.id);
  }
  return { moved, duplicates };
}

// the entries older than TRASH_DAYS go for good → whether any did
export function emptyOldTrash(library, now = Date.now()) {
  const kept = (library.trash ?? []).filter((entry) => now - entry.deletedAt < TRASH_DAYS * DAY);
  if (kept.length === (library.trash ?? []).length) return false;
  if (kept.length) library.trash = kept;
  else delete library.trash;
  return true;
}

export const trashedUntil = (entry) => entry.deletedAt + TRASH_DAYS * DAY;

// A deck back from the trash, under its own name, or numbered when a deck has it now ("Spanish 2").
// Deleted cards go back into their deck, if it's still there (a card whose front it has now stays in
// the trash: `skipped`), or come back in a deck of their own. → { deck, entry, skipped }
export function restoreDeck(library, entryId) {
  const entry = (library.trash ?? []).find((each) => each.id === entryId);
  if (!entry) throw new Error(t("errors.notInTrash"));
  const home = entry.kind === "cards" && library.decks.find((d) => d.id === entry.deck.id);
  if (home) {
    const index = frontIndex(library, home.id);
    const back = entry.cards.filter((card) => !index.has(frontKey(card.front)));
    const skipped = entry.cards.filter((card) => !back.includes(card));
    library.cards.push(...back);
    if (skipped.length) entry.cards = skipped;
    else library.trash = library.trash.filter((each) => each !== entry);
    if (!library.trash.length) delete library.trash;
    return { deck: home, entry: { ...entry, cards: back }, skipped: skipped.length };
  }
  let name = entry.deck.name;
  for (let n = 2; findDeck(library, name); n++) name = `${Array.from(entry.deck.name).slice(0, MAX_DECK_NAME - String(n).length - 1).join("")} ${n}`;
  // its id may be taken by now (cards of it brought back first came in a deck of their own): a new one
  const id = library.decks.some((d) => d.id === entry.deck.id) ? newId("d") : entry.deck.id;
  const deck = { ...entry.deck, id, name };
  library.decks.push(deck);
  library.cards.push(...entry.cards.map((card) => Object.assign(card, { deckId: id })));
  // a deck merged into another takes its cards back from there, the ones still in it
  const merged = Array.isArray(entry.merged?.cardIds) && new Set(entry.merged.cardIds);
  const taken = merged ? library.cards.filter((card) => merged.has(card.id) && card.deckId === entry.merged.into) : [];
  for (const card of taken) card.deckId = deck.id;
  library.trash = library.trash.filter((each) => each !== entry);
  if (!library.trash.length) delete library.trash;
  return { deck, entry: { ...entry, cards: [...entry.cards, ...taken] }, skipped: 0 };
}

// A deck's new name: not empty, not too long, and not another deck's → the deck
export function renameDeck(library, deckId, name) {
  const trimmed = plainText(name).trim();
  if (!trimmed) throw new Error(t("errors.deckNeedsName"));
  if (Array.from(trimmed).length > MAX_DECK_NAME) throw new Error(t("errors.deckNameTooLong", { max: MAX_DECK_NAME }));
  const deck = library.decks.find((d) => d.id === deckId);
  if (!deck) throw new Error("That deck doesn't exist.");
  const other = findDeck(library, trimmed);
  if (other && other !== deck) throw new Error(t("errors.deckExists", { deck: other.name }));
  deck.name = trimmed;
  return deck;
}

export const findDeck = (library, nameOrId) =>
  library.decks.find((deck) => deck.id === nameOrId) ?? library.decks.find((deck) => sameName(deck.name, nameOrId)) ?? null;

export function createDeck(library, { name, type = "translation", languages = null, directions = "both", tour = false, kind = null, now = Date.now() }) {
  const trimmed = plainText(name).trim();
  if (!trimmed) throw new Error(t("errors.deckNeedsName"));
  if (Array.from(trimmed).length > MAX_DECK_NAME) throw new Error(t("errors.deckNameTooLong", { max: MAX_DECK_NAME }));
  const existing = findDeck(library, trimmed);
  if (existing) throw new Error(t("errors.deckExists", { deck: existing.name }));
  if (!CARD_TYPES.includes(type)) throw new Error(`Unknown card type "${type}".`);
  if (!DIRECTIONS.includes(directions)) throw new Error(`Unknown direction "${directions}".`);

  if (kind && !DECK_KINDS.includes(kind)) throw new Error(`Unknown deck kind "${kind}".`);

  const deck = { id: newId("d"), name: trimmed, type, languages: cleanLanguages(languages), directions, tour, ...(kind && { kind }), created: now };
  library.decks.push(deck);
  return deck;
}

// Progress is kept per direction, so turning one off only stops asking it: its progress stays for later.
// `updated` says when: an Anki package written later makes its notes ask the new way too
export function setDirections(library, deckId, directions, now = Date.now()) {
  if (!DIRECTIONS.includes(directions)) throw new Error(`Unknown direction "${directions}".`);
  const deck = library.decks.find((d) => d.id === deckId);
  if (!deck) throw new Error("That deck doesn't exist.");
  if (deck.directions !== directions) deck.updated = now;
  deck.directions = directions;
  return deck;
}

// `languages`: { front, back } as ISO 639-1 codes ("und": not one language), or null to go back to guessing
const LANGUAGE_CODE = /^[a-z]{2,3}$/;
function cleanLanguages(languages) {
  if (!languages) return null;
  const code = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");
  const [front, back] = [code(languages.front), code(languages.back)];
  if (!LANGUAGE_CODE.test(front) || !LANGUAGE_CODE.test(back)) throw new Error(`Unknown language "${languages.front} → ${languages.back}".`);
  return { front, back };
}

export function setLanguages(library, deckId, languages) {
  const clean = cleanLanguages(languages);
  const deck = library.decks.find((d) => d.id === deckId);
  if (!deck) throw new Error("That deck doesn't exist.");
  deck.languages = clean;
  return deck;
}

// → the ids of the cards that went with it, so their progress can be dropped too
export function removeDeck(library, deckId) {
  const removed = cardsOf(library, deckId).map((card) => card.id);
  library.decks = library.decks.filter((deck) => deck.id !== deckId);
  library.cards = library.cards.filter((card) => card.deckId !== deckId);
  return removed;
}

export const cardsOf = (library, deckId) => library.cards.filter((card) => card.deckId === deckId);

// a card with the same front (ignoring case and punctuation: see frontKey) in the same deck. `index`,
// a Map of frontKey → card for the deck, saves reading every card again (an import adds thousands)
export const findDuplicate = (library, deckId, front, index = null) => {
  const key = frontKey(front);
  if (index) return index.get(key) ?? null;
  return library.cards.find((card) => card.deckId === deckId && frontKey(card.front) === key) ?? null;
};
export const frontIndex = (library, deckId) => new Map(cardsOf(library, deckId).map((card) => [frontKey(card.front), card]));

// → { card, duplicate }: `duplicate` is the existing card when the front is already in the deck (nothing is added then)
// `cloze`: the front has {{gaps}}, each asked as a card of its own; the back is then only a hint
// `index`: the deck's frontIndex, kept up to date here (see findDuplicate)
// `guid`: the note in a Dracosh package it came from, so going back to Anki it's that note again;
// `fromAnki`: it came from a note of Anki's own (see apkg.js), which Anki still has
export function addCard(library, deckId, { front, back, example = "", tags = [], cloze = false, id, guid, fromAnki = false, ai = false, now = Date.now() }, index = null) {
  if (!library.decks.some((deck) => deck.id === deckId)) throw new Error("That deck doesn't exist.");
  const cleanFront = plainText(front).trim();
  const cleanBack = cleanList(back);
  const isCloze = Boolean(cloze) && gapsOf(cleanFront).length > 0;
  if (!cleanFront) throw new Error(t("errors.cardNeedsFront"));
  if (!cleanBack.length && !isCloze) throw new Error(t("errors.cardNeedsBack"));

  const duplicate = findDuplicate(library, deckId, cleanFront, index);
  if (duplicate) return { card: null, duplicate };

  const card = { id: id ? String(id) : newId("c"), deckId, front: cleanFront, back: cleanBack, example: plainText(example).trim(), tags: cleanList(tags), ...(isCloze && { cloze: true }), ...(guid && { guid: String(guid) }), ...(fromAnki && { fromAnki: true }), ...(ai && { ai: true }), created: now, updated: now };
  if (id && library.cards.some((c) => c.id === card.id)) throw new Error(`A card with id ${card.id} already exists.`);
  library.cards.push(card);
  index?.set(frontKey(cleanFront), card);
  return { card, duplicate: null };
}

export function updateCard(library, cardId, patch, now = Date.now()) {
  const card = library.cards.find((c) => c.id === cardId);
  if (!card) throw new Error("That card doesn't exist.");
  const front = patch.front !== undefined ? plainText(patch.front).trim() : card.front;
  const back = patch.back !== undefined ? cleanList(patch.back) : card.back;
  const cloze = (patch.cloze !== undefined ? Boolean(patch.cloze) : Boolean(card.cloze)) && gapsOf(front).length > 0;
  if (!front) throw new Error(t("errors.cardNeedsFront"));
  if (!back.length && !cloze) throw new Error(t("errors.cardNeedsBack"));
  const duplicate = findDuplicate(library, card.deckId, front);
  if (duplicate && duplicate.id !== card.id) throw new Error(t("errors.frontExists", { front }));
  Object.assign(card, { front, back });
  if (cloze) card.cloze = true;
  else delete card.cloze;
  if (patch.example !== undefined) card.example = plainText(patch.example).trim();
  if (patch.tags !== undefined) card.tags = cleanList(patch.tags);
  // a card written by AI help stays marked (`ai`) until it's changed or checked
  if (patch.ai) card.ai = true;
  else delete card.ai;
  card.updated = now;
  return card;
}

// a card written by AI help, looked over and found right: its mark goes
export function confirmCard(library, cardId) {
  const card = library.cards.find((c) => c.id === cardId);
  if (!card) throw new Error("That card doesn't exist.");
  delete card.ai;
  return card;
}

// The quiz's word shape, so the scheduler and session keep working unchanged. A cloze card is asked one
// gap at a time ("c1", "c2"…), whatever the deck's direction.
export const toWords = (cards) =>
  cards.map((card) => ({
    noteId: card.id,
    word: card.front,
    translations: card.back,
    example: card.example,
    ...(card.ai && { ai: true }),
    ...(card.cloze && { cloze: gapsOf(card.front), directions: gapsOf(card.front).map((_, i) => `c${i + 1}`) })
  }));
