import { Fragment, useEffect, useRef, useState } from "react";
import { Box, useInput } from "ink";
import { DECK_KINDS, MAX_DECK_NAME, typedSides } from "../library.js";
import { waitsFor } from "../quickadd.js";
import { blankGap, formatLine, gapsOf, parseBack, parseLine, plainFront } from "../cardline.js";
import { readCardList } from "../cardlist.js";
import { frontKey } from "../judge.js";
import { isKnown, languageName } from "../language.js";
import { LanguagePicker, pairText } from "./Languages.js";
import { providerName } from "../ai.js";
import { suggestCard, suggestCards } from "../assist.js";
import { AnswerInput } from "./AnswerInput.js";
import { Choice, choiceHints } from "./Choice.js";
import { t } from "../i18n.js";
import { cellWidth, cutToWidth, html, KeyHints, Text, theme, usePanelWidth, useWindow } from "./kit.js";

const SHOWN_CARDS = 5; // the cards added so far, newest last
const SHOWN_SHORT = 3; // in a window as short as 24 rows, where the ways to add a card go too once you've added one
const SHORT_ROWS = 30;
const PASTE_ROWS = 8; // rows of a pasted list on screen at once
const answers = (back) => back.join(" / ");

// How a card will be asked: a cloze's gaps under the field, and a new deck's way once picked
// ("kot → ?  you type cat / kitty")
function askedAs(fields, directions) {
  if (fields.cloze) return t("add.preview.cloze", { prompt: blankGap(fields.front, 0) + (fields.back.length ? ` (${answers(fields.back)})` : ""), count: gapsOf(fields.front).length });
  const [front, back] = [fields.front, answers(fields.back)];
  if (directions === "backward") return t("add.preview.asks", { prompt: back, answer: front });
  const forward = t("add.preview.asks", { prompt: front, answer: back });
  return directions === "both" ? t("add.preview.both", { forward, backward: t("add.preview.asks", { prompt: back, answer: front }) }) : forward;
}

// what would have to be typed in the quiz starts with "/", which opens the commands there
function startsWithSlash(fields, directions) {
  const slash = (text) => text.startsWith("/");
  if (fields.cloze) return gapsOf(fields.front).some(slash);
  return typedSides({ directions: directions ?? "forward" }).some((side) => [fields[side]].flat().some(slash));
}

// A pasted list, read the way `dracosh import` reads a file (src/cardlist.js): Dracosh lines, rows
// copied from a spreadsheet or an Anki or Quizlet export, or a list with dashes. Lines that can't be
// added as they are say why. A row that isn't a Dracosh line is shown as one, for fixing.
function readPaste(list, existing, directions) {
  return list.items.map(({ source, fields }) => {
    const issue = issueOf(fields, directions, existing.has(frontKey(fields.front)));
    return { line: list.format === "lines" && !source.includes("\t") ? source : formatLine(fields), fields, issue, dropped: false };
  });
}

const issueOf = (fields, directions, inDeck) =>
  !fields.front ? "noFront" : !fields.cloze && !fields.back.length ? "noBack" : startsWithSlash(fields, directions) ? "slash" : inDeck ? "inDeck" : null;

// A line repeating an earlier one (kept, not dropped) waits; drop or fix either and the other is free
function withRepeats(items) {
  const seen = new Set();
  return items.map((item) => {
    if (item.dropped || item.issue) return item;
    const key = frontKey(item.fields.front);
    if (seen.has(key)) return { ...item, issue: "twice" };
    seen.add(key);
    return item;
  });
}

// /add: a small form inside the app. You pick one of your decks or start a new one (your first one
// replaces the tour), then add cards one line each until Esc: "kot = cat; kitty // example". After a new
// deck's first card it asks which way the deck is asked. A pasted list opens a review first.
// `actions` reads and writes the library; `startNew` skips the deck list ("+ New deck" in /decks).
// `suggest` (from the welcome): { name, example, request? }, a deck name to start from, a card in your
// pair and, for a first deck from AI help, what to ask it for.
// `into`: straight to adding cards to this deck (+ Add cards in /cards). `ai`: settings.ai, for
// suggestions while a card is typed (null: none). `waiting`: { list, done } for the words `dracosh add`
// kept for later (src/quickadd.js): the deck's next one starts in the field.
// the ways to add a card, a name and what to type side by side
function Ways({ example, ai }) {
  const rows = [
    { name: t("add.ways.type"), what: example, typed: true },
    { name: t("add.ways.paste"), what: t("add.ways.pasteWhat") },
    ai && { name: `✦ ${t("add.ways.ai")}`, what: t("add.ways.aiExample"), typed: true, color: theme.accent }
  ].filter(Boolean);
  const width = Math.max(...rows.map((row) => cellWidth(row.name))) + 3;
  return html`
    <${Box} flexDirection="column" marginTop=${1}>
      ${rows.map(
        (row) => html`
          <${Box} key=${row.name}>
            <${Box} width=${width} flexShrink=${0}><${Text} color=${row.color} dimColor=${!row.color}>${row.name}<//><//>
            <${Text} wrap="truncate-end" color=${row.typed ? row.color : undefined} dimColor=${!row.typed}>${row.what}<//>
          <//>
        `
      )}
    <//>
  `;
}

export function AddCard({ current, actions, onDone, startNew = false, suggest = null, into = null, ai = null, waiting = null }) {
  const panel = usePanelWidth();
  const { rows } = useWindow();
  const [step, setStep] = useState("loading"); // loading | pick | deck | kind | line | back | direction | review | fix | saving
  const [decks, setDecks] = useState([]);
  const [picked, setPicked] = useState(0);
  const [deck, setDeck] = useState(null); // { name, directions, isNew }: isNew until its direction is picked
  const [newDeck, setNewDeck] = useState(null); // { name, removed } once a deck was started here
  const [added, setAdded] = useState([]); // cards added (or fixed) in this /add, oldest first
  const stale = useRef([]); // progress keys of fixed cards that no longer exist
  const [draft, setDraft] = useState(null); // a front waiting for its back (a line without " = ")
  const [editing, setEditing] = useState(null); // the added card being fixed (↑)
  const [field, setField] = useState({ key: 0, initial: "" }); // a new key clears the field
  const [typed, setTyped] = useState(""); // what's in the field, for the preview
  const [duplicate, setDuplicate] = useState(null);
  const [direction, setDirection] = useState(0);
  const [naming, setNaming] = useState(null); // { name, selected }: a new deck, and what it's for
  const [sample, setSample] = useState(null); // the card the direction question shows
  const busy = useRef(false); // a save in flight: Enter again does nothing
  const [pasted, setPasted] = useState(null); // { items, selected, confirm, total, ai? }: ai = { request, writing, problem } for a list from AI help
  const listing = useRef(null); // the AI list being written: its AbortController
  const [spin, setSpin] = useState(0);
  const writing = Boolean(pasted?.ai?.writing);
  useEffect(() => {
    if (!writing) return;
    const timer = setInterval(() => setSpin((n) => n + 1), 100);
    return () => clearInterval(timer);
  }, [writing]);
  useEffect(() => () => listing.current?.abort(), []);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const lookup = useRef(0);
  const taken = useRef(new Set()); // the fronts whose suggestion was taken (Tab) in this /add
  const help = useAssist({ ai, actions, deck, step, typed, draft, added });
  const [offered, setOffered] = useState(null); // { word, left, line }: a word `dracosh add` kept, in the field as `line`
  const skipped = useRef(new Set()); // waiting words that couldn't be dropped: not offered again in this /add
  const aside = useRef(false); // Esc: no more waiting words in this /add (they stay on the list)
  const offering = useRef(0); // the latest offer: one coming back after another, a ↑ or typing is dropped

  // the deck's next waiting word, as the start of a card line ("perro = "), with AI's suggestion after it;
  // in a deck with the language you're learning on the back, as its back (" = perro", the cursor before it)
  function offerWaiting(deckName) {
    if (!waiting || aside.current) return;
    const mark = ++offering.current;
    Promise.all([waiting.list(), actions.languagesOf(deckName).catch(() => null)]).then(([words, found]) => {
      if (mark !== offering.current) return;
      const mine = words.filter((word) => waitsFor(word, deckName) && !skipped.current.has(frontKey(word.text)));
      if (!mine.length) return setOffered(null);
      const onBack = found?.learning?.side === "back";
      const line = onBack ? ` = ${mine[0].text}` : `${mine[0].text} = `;
      setOffered({ word: mine[0], left: mine.length - 1, line });
      clearField(line, onBack);
    }, () => {});
  }

  useEffect(() => {
    actions.ownDecks().then(
      (own) => {
        setDecks(own);
        setPicked(Math.max(0, own.findIndex((d) => d.name === current)));
        setStep(own.length && !startNew ? "pick" : "deck");
        if (suggest?.name && (startNew || !own.length)) clearField(suggest.name);
        const given = into ? own.findIndex((d) => d.name === into) : -1;
        if (given >= 0) pickDeck(given, own);
      },
      (err) => setError(err.message)
    );
  }, []);

  // `dropped`: a card was half written (its front typed, or a paste not added) when /add ended
  const finish = () => onDone({ deck: newDeck?.name ?? null, removed: newDeck?.removed ?? [], stale: stale.current, added: added.length, dropped: Boolean(draft || pasted) });

  const clearField = (initial = "", atStart = false) => {
    setField((f) => ({ key: f.key + 1, initial, atStart }));
    setTyped(initial);
    setDuplicate(null);
  };

  // the field changed: the preview follows, and a front already in the deck is flagged as you type
  function onType(value, cleared = false) {
    // Esc on a waiting word keeps it, and the others, for another time: the field is yours, and the next Esc
    // leaves. A word erased by hand is dropped from the list, and the next one takes its place
    if (offered && !value.trim() && step === "line" && !editing) {
      const word = offered.word;
      setOffered(null);
      if (cleared) aside.current = true;
      else {
        const mark = ++offering.current;
        waiting.done(word).then(
          () => setMessage(t("add.waitingDropped", { text: word.text })),
          (err) => (skipped.current.add(frontKey(word.text)), setError(err.message))
        ).then(() => mark === offering.current && offerWaiting(deck.name)); // unless you type on
      }
    } else if (value.trim()) offering.current++; // typing your own card: no waiting word lands over it
    setTyped(value);
    setError("");
    if (step !== "line") return;
    const { front } = parseLine(value);
    const ask = ++lookup.current;
    if (!front) return setDuplicate(null);
    actions.existingCard(deck.name, front).then((card) => ask === lookup.current && setDuplicate(card && card.id !== editing?.id ? card : null), () => {});
  }

  async function startDeck(name, kind) {
    if (busy.current) return;
    busy.current = true;
    try {
      const { deck: created, removed } = await actions.startDeck({ name, kind });
      setNaming(null);
      setDeck({ name: created.name, directions: created.directions, kind, isNew: true });
      const request = kind === "language" && suggest?.request; // from the welcome: a list from AI, ready to ask for
      setNewDeck({ name: created.name, removed });
      setMessage(t(request ? "add.deckReadyAi" : "add.deckReady", { deck: created.name }));
      clearField(request ? `?${request}` : "");
      setStep("line");
    } catch (err) {
      setError(err.message);
    } finally {
      busy.current = false;
    }
  }

  // after a new deck's first card (or first pasted cards): which way it's asked
  const afterSave = (card) => {
    clearField();
    if (deck.isNew && !card.cloze) {
      setDirection(0);
      setSample(card);
      setLangs(null);
      actions.languagesOf(deck.name).then((found) => {
        setLangs(found);
        shownPair.current = pairText(found);
      }, () => {});
      picking.current = false;
      typedAhead.current = "";
      return setStep("direction");
    }
    setStep("line");
    noticeLanguages();
    offerWaiting(deck.name);
  };

  // As cards come in, the guess at the deck's languages firms up: a new guess is said once, so a
  // wrong one doesn't go unnoticed
  const shownPair = useRef(null);
  function noticeLanguages() {
    actions.languagesOf(deck?.name ?? "").then((found) => {
      const pair = pairText(found);
      const tells = isKnown(found.front) && isKnown(found.back);
      // it stays under the field until the next card is saved
      setLanguageNote(found.guessed && tells && shownPair.current !== pair ? pair : "");
      if (tells) shownPair.current = pair;
    }, () => {});
  }

  async function save(typed) {
    if (busy.current) return;
    busy.current = true;
    // an answer or the example AI suggested for this front, taken and still there: the card is AI's,
    // marked until it's checked. A card fixed (↑) with nothing changed keeps its mark.
    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const suggested = taken.current.has(frontKey(typed.front)) && help.suggestionFor(typed.front);
    const written = Boolean(suggested && (typed.back.some((answer) => suggested.back.some((other) => same(answer, other))) || (typed.example && suggested.example && same(typed.example, suggested.example))));
    const fields = { ...typed, ai: written || Boolean(editing?.ai && formatLine(typed) === formatLine(editing)) };
    try {
      if (editing) {
        const { card, staleKeys } = await actions.updateCardIn(deck.name, editing.id, fields);
        stale.current.push(...staleKeys);
        setAdded((list) => list.map((c) => (c.id === card.id ? { ...card, fixed: true } : c)));
        setMessage(t("add.fixed", { front: plainFront(card.front) }));
        setEditing(null);
        setDraft(null);
        clearField();
        return setStep("line");
      }
      const { card, duplicate: existing } = await actions.addCardTo(deck.name, fields);
      if (existing) return setError(t("add.duplicateCard", { front: existing.front, deck: deck.name }));
      // the waiting word this card was started from (its front or one of its answers) is off the list
      if (offered && [card.front, ...(card.back ?? [])].some((side) => frontKey(side) === frontKey(offered.word.text))) {
        await waiting.done(offered.word).catch(() => {});
      }
      setOffered(null);
      setDraft(null);
      setAdded((list) => [...list, card]);
      setMessage("");
      afterSave(card);
    } catch (err) {
      setError(err.message);
    } finally {
      busy.current = false;
    }
  }

  function submit(text) {
    const value = text.trim();
    setError("");
    setMessage("");
    if (step === "deck") {
      if (!value) return setError(t("add.needName"));
      if (Array.from(value).length > MAX_DECK_NAME) return setError(t("add.nameTooLong", { max: MAX_DECK_NAME }));
      return actions.existingDeck(value).then((existing) => {
        if (existing) return setError(t("add.duplicateDeck", { deck: existing.name }));
        if (value === suggest?.name) return startDeck(value, "language"); // named after the language you're learning
        setNaming({ name: value, selected: 0 });
        setStep("kind");
      }, (err) => setError(err.message));
    }
    if (step === "line") {
      if (!value) return setError(t("add.needFront"));
      if (ai && value === "?") return setError(t("add.ai.needRequest"));
      if (/^\?\s*\S/.test(value) && !value.includes(" = ")) {
        if (ai) return askForList(value.slice(1).trim());
        return setError(t("add.ai.listOff"));
      }
      const fields = parseLine(value);
      if (!fields.front) return setError(t("add.needFront"));
      if (duplicate) return; // the warning is already under the field
      if (!fields.cloze && !fields.hasBack) {
        setDraft(fields);
        clearField();
        return setStep("back");
      }
      if (!fields.cloze && !fields.back.length) return setError(t("add.needBack"));
      return save(fields);
    }
    if (step === "back") {
      const { back, example } = parseBack(value);
      if (!back.length) return setError(t("add.needBack"));
      return save({ ...draft, back, example: example || draft.example });
    }
    if (step === "fix") {
      if (!value) return setStep("review"); // nothing typed: the line stays as it was
      const fields = parseLine(value);
      return actions
        .existingCard(deck.name, fields.front)
        .catch(() => null)
        .then((existing) => {
          setPasted((p) => {
            const issue = issueOf(fields, deck.isNew ? null : deck.directions, Boolean(existing));
            return { ...p, items: p.items.map((item, i) => (i === p.selected ? { ...item, line: value, fields, issue, dropped: false, changed: item.changed || value !== item.line } : item)), confirm: false };
          });
          setStep("review");
        });
    }
  }

  // Esc on an empty field: one step back at a time, and out of /add from the plain card line
  function back() {
    setError("");
    if (step === "back") {
      clearField(formatLine(draft));
      setDraft(null);
      return setStep("line");
    }
    if (step === "fix") return setStep("review");
    if (step === "deck" && decks.length && !startNew) return setStep("pick");
    if (step === "line" && editing) {
      setEditing(null);
      setMessage("");
      return clearField();
    }
    finish();
  }

  // ↑ on an empty line: the last card comes back into the field, and Enter saves it fixed
  function recall() {
    const last = added.at(-1);
    if (!last || step !== "line") return;
    offering.current++;
    setEditing(last);
    setMessage(t("add.fixing", { front: plainFront(last.front) }));
    clearField(formatLine(last));
  }

  function pickDeck(index, list = decks) {
    if (index === list.length) return setStep("deck");
    setDeck({ name: list[index].name, directions: list[index].directions, isNew: false });
    actions.languagesOf(list[index].name).then((found) => (shownPair.current = pairText(found)), () => {});
    clearField();
    setStep("line");
    offerWaiting(list[index].name);
  }

  // Keys that aren't an answer to the question (the next card, typed straight away) keep the first
  // choice and go into the field, so nothing typed is lost
  // Typing the next card right away keeps option 1: the keys wait in `typedAhead` until the field is back.
  // `picking` stays set for the rest of the step, so a key that lands while the pick saves can't pick again.
  const [langs, setLangs] = useState(null); // the new deck's languages, as guessed from its first card
  const [languageNote, setLanguageNote] = useState(""); // a new guess at the deck's languages
  const writes = useRef(Promise.resolve()); // library writes one after another, so none overwrites another
  const inTurn = (write) => (writes.current = writes.current.catch(() => {}).then(write));
  const typedAhead = useRef("");
  const picking = useRef(false);
  const pickedByChoice = useRef(false);
  const shownAhead = useRef(""); // the typedAhead the field was drawn with // the key Choice just took (1-3, Enter, Esc) isn't the next card's text
  async function pickDirection(index) {
    if (picking.current) return;
    picking.current = true;
    const chosen = ["forward", "backward", "both"][index];
    try {
      await inTurn(() => actions.setDirections(deck.name, chosen));
      setDeck((d) => ({ ...d, directions: chosen, isNew: false }));
      setMessage(t("add.directionSet", { how: askedAs(sample, chosen) }));
    } catch (err) {
      setError(err.message);
    }
    const lines = typedAhead.current.split(/\r\n|\r|\n/).filter((line) => line.trim());
    if (lines.length > 1) return void openPaste(typedAhead.current); // a list pasted in: the review, as on the field
    // `ahead`: the field starts with typedAhead as it is when the field is drawn
    setField((f) => ({ key: f.key + 1, initial: "", ahead: true }));
    setDuplicate(null);
    setStep("line");
  }

  // a key can still land in typedAhead after the field was drawn and before it listens: draw it again
  useEffect(() => {
    if (!field.ahead) return;
    if (typedAhead.current !== shownAhead.current) return setField((f) => ({ ...f, key: f.key + 1 }));
    setTyped(typedAhead.current);
  }, [field]);

  // a pasted list: each line checked against the deck before anything is saved
  async function openPaste(text) {
    const list = readCardList(text, { comments: false }); // a pasted "#tag = hashtag" is a card
    if (!list.items.length) return setStep("line");
    setEditing(null);
    const fronts = await Promise.all(list.items.map((item) => actions.existingCard(deck.name, item.fields.front).catch(() => null)));
    const existing = new Set(fronts.filter(Boolean).map((card) => frontKey(card.front)));
    setPasted({ items: readPaste(list, existing, deck.isNew ? null : deck.directions), selected: 0, confirm: false, total: list.items.length });
    setError("");
    setMessage("");
    setStep("review");
  }

  // "?20 words for the kitchen": AI help writes a list into the review as it goes; none is kept
  // until you keep it (space, or a for all)
  async function askForList(request) {
    listing.current?.abort();
    const controller = (listing.current = new AbortController());
    setEditing(null); // the list's cards are new ones: the last card isn't being fixed any more
    setPasted({ items: [], selected: 0, confirm: false, total: 0, ai: { request, writing: true, problem: "" } });
    setError("");
    setMessage("");
    clearField();
    setStep("review");
    const update = (change) => setPasted((p) => (p && listing.current === controller ? change(p) : p));
    try {
      const [languages, cards] = await Promise.all([actions.languagesOf(deck.name).catch(() => ({})), actions.cardsIn(deck.name).catch(() => [])]);
      const known = new Set([...cards, ...added].map((card) => frontKey(card.front)));
      const directions = deck.isNew ? null : deck.directions;
      await suggestCards(ai, {
        request,
        languages,
        cards: [...cards, ...added],
        signal: controller.signal,
        onCard: (fields) => update((p) => ({ ...p, total: p.total + 1, items: [...p.items, { line: formatLine(fields), fields, issue: issueOf(fields, directions, known.has(frontKey(fields.front))), dropped: true, ai: true }] }))
      });
      update((p) => ({ ...p, ai: { ...p.ai, writing: false, problem: p.items.length ? "" : t("add.ai.noList") } }));
    } catch (err) {
      if (controller.signal.aborted) return;
      update((p) => ({ ...p, ai: { ...p.ai, writing: false, problem: err.message } }));
    }
  }

  async function addPasted() {
    const ready = withRepeats(pasted.items).filter((item) => !item.dropped && !item.issue);
    if (!ready.length) return setError(t(pasted.ai ? "add.ai.nothingKept" : "add.paste.nothing"));
    // what's kept so far is added; the rest of the list isn't written
    listing.current?.abort();
    listing.current = null;
    if (pasted.ai?.writing) setPasted((p) => ({ ...p, ai: { ...p.ai, writing: false } }));
    setStep("saving");
    try {
      const { added: cards } = await actions.addCardsTo(deck.name, ready.map((item) => ({ ...item.fields, ai: Boolean(item.ai && !item.changed) })));
      setAdded((list) => [...list, ...cards]);
      setPasted(null);
      const skipped = pasted.items.length - ready.length - pasted.items.filter((item) => item.dropped).length;
      setMessage([t("add.paste.added", { count: cards.length, deck: deck.name }), skipped > 0 && t("add.paste.skipped", { count: skipped })].filter(Boolean).join(" "));
      if (cards.length) return afterSave(cards.find((card) => !card.cloze) ?? cards[0]);
      setStep("line");
    } catch (err) {
      setError(err.message);
      setStep("review");
    }
  }

  useInput(
    (input, key) => {
      if (pickedByChoice.current) return void (pickedByChoice.current = false);
      if (key.rightArrow && langs && !picking.current) return setStep("languages");
      if (picking.current && (key.backspace || key.delete)) return void (typedAhead.current = typedAhead.current.slice(0, -1));
      if (!input || key.ctrl || key.meta || key.tab || key.escape || key.return) return;
      if (!picking.current && /^[1-3]$/.test(input)) return; // Choice's own key
      typedAhead.current += input;
      pickDirection(0);
    },
    { isActive: step === "direction" }
  );

  useInput(
    (input, key) => {
      const keeping = pasted.items.some((item) => !item.dropped && !item.issue);
      if (key.escape) {
        // an AI list with nothing kept goes at once; anything kept or pasted is asked about first
        if (pasted.confirm || (pasted.ai && !keeping)) {
          listing.current?.abort();
          listing.current = null;
          // an AI list let go: its request is back in the field, to change and ask again
          if (pasted.ai) clearField(`?${pasted.ai.request}`);
          setPasted(null);
          setError("");
          return setStep("line");
        }
        return setPasted((p) => ({ ...p, confirm: true }));
      }
      if (pasted.confirm) setPasted((p) => ({ ...p, confirm: false }));
      if (!pasted.items.length) return; // an AI list still on its way
      if (key.upArrow) return setPasted((p) => ({ ...p, selected: Math.max(0, p.selected - 1) }));
      if (key.downArrow) return setPasted((p) => ({ ...p, selected: Math.max(0, Math.min(p.items.length - 1, p.selected + 1)) }));
      if (input === "x" || (pasted.ai && input === " ")) return setPasted((p) => ({ ...p, items: p.items.map((item, i) => (i === p.selected ? { ...item, dropped: !item.dropped } : item)) }));
      if (pasted.ai && input === "a") {
        // all kept, or with all kept already, none
        const all = pasted.items.every((item) => item.issue || !item.dropped);
        return setPasted((p) => ({ ...p, items: p.items.map((item) => (item.issue ? item : { ...item, dropped: all })) }));
      }
      if (input === "e") {
        clearField(pasted.items[pasted.selected].line);
        return setStep("fix");
      }
      if (key.return) addPasted();
    },
    { isActive: step === "review" }
  );

  async function saveLanguages(languages) {
    setStep("direction");
    try {
      const saved = await inTurn(() => actions.setLanguages(deck.name, languages));
      setLangs(saved);
      shownPair.current = pairText(saved);
    } catch (err) {
      setError(err.message);
    }
  }

  if (step === "languages") return html`<${LanguagePicker} deck=${deck.name} sample=${sample} languages=${langs} learning=${langs.learning} home=${langs.home} onDone=${saveLanguages} onCancel=${() => setStep("direction")} />`;

  const title =
    step === "pick" ? t("add.titlePick") : step === "deck" || step === "kind" ? t(decks.length ? "add.titleNew" : "add.titleFirst") : step === "review" || step === "fix" ? t(pasted?.ai ? "add.ai.listTitle" : "add.paste.title", { deck: deck.name }) : t("add.titleCard", { deck: deck?.name ?? "" });
  const fieldLabel = step === "deck" ? "deck" : step === "back" ? "back" : step === "line" || step === "fix" ? "line" : null;
  // with a suggestion on screen, the card it would make (Tab takes it)
  const asking = Boolean(ai && step === "line" && !editing && typed.startsWith("?")); // "?…" asks AI for a list
  const parsed = step === "line" && typed.trim() && !asking ? parseLine(typed + help.ghost) : null;
  // only what isn't plain from the line itself: a cloze's gaps, or how a lone front goes on (unless AI
  // help is busy with its back)
  const preview = !parsed ? null : parsed.cloze ? askedAs(parsed, null) : parsed.back.length || parsed.hasBack || help.status ? null : t("add.preview.noBack");
  const shownPaste = pasted ? withRepeats(pasted.items) : [];
  const ready = shownPaste.filter((item) => !item.dropped && !item.issue).length;
  const narrow = panel < 60;
  const short = rows > 0 && rows < SHORT_ROWS;
  const shownCards = short ? SHOWN_SHORT : SHOWN_CARDS;
  const firstRow = pasted ? Math.max(0, Math.min(pasted.selected - Math.floor(PASTE_ROWS / 2), pasted.items.length - PASTE_ROWS)) : 0;
  const label = (text) => cutToWidth(text, Math.max(12, Math.floor(panel / 2) - 8)); // a long front or definition shortened in the list

  return html`
    <${Fragment}>
      <${Box} flexDirection="column" borderStyle="round" borderColor=${theme.accent} paddingX=${2} width=${panel}>
        <${Text} bold color=${theme.accent}>${title}<//>
        ${added.length > 0 && (step === "line" || step === "back" || (step === "direction" && !short) || step === "saving") &&
        html`
          <${Box} flexDirection="column" marginTop=${1}>
            ${added.length > shownCards && html`<${Text} dimColor>${t("add.more", { count: added.length - shownCards })}<//>`}
            ${added.slice(-shownCards).map((card) => html`<${Text} key=${card.id} dimColor wrap="truncate-end"><${Text} color=${card.ai ? theme.accent : theme.good}>${card.ai ? "✦" : card.fixed ? "✎" : "✓"}<//> ${card.cloze ? plainFront(card.front) : `${card.front} = ${answers(card.back)}`}<//>`)}
          <//>
        `}
        ${message && html`<${Box} marginTop=${1}><${Text} color=${theme.good}>${message}<//><//>`}
        ${languageNote && step === "line" && html`<${Text} dimColor>${t("add.languagesNow", { pair: languageNote })}<//>`}
        ${offered && step === "line" && !editing && html`<${Box} marginTop=${1}><${Text} color=${theme.accent}>${t("add.waiting")}${offered.left ? ` · ${t("add.waitingLeft", { count: offered.left })}` : ""}<//><//>`}
        ${step === "back" && draft && html`<${Box} marginTop=${1}><${Text} dimColor>${draft.front}  =<//><//>`}
        ${fieldLabel &&
        html`
          <${Box} flexDirection="column" marginTop=${1}>
            <${Text} bold>${t(`add.fields.${fieldLabel}.label`)}<//>
            ${fieldLabel === "line"
              ? !asking && !(short && added.length) && html`<${Ways} example=${(deck?.kind !== "terms" && suggest?.example) || t("add.fields.line.hint")} ai=${ai && !editing} />`
              : html`<${Text} dimColor>${t(`add.fields.${fieldLabel}.hint`)}<//>`}
            <${Box} marginTop=${1}>
              <${AnswerInput}
                key=${`${fieldLabel}-${field.key}`}
                plain
                initial=${field.ahead ? (shownAhead.current = typedAhead.current) : field.initial}
                atStart=${!field.ahead && field.atStart}
                onSubmit=${submit}
                onExit=${back}
                onChange=${onType}
                onRecall=${step === "line" ? recall : undefined}
                cardLine=${step === "line" || step === "fix"}
                onPaste=${step === "line" ? openPaste : undefined}
                ghost=${help.ghost}
                onGhost=${() => help.front && taken.current.add(frontKey(help.front))}
              />
            <//>
            ${help.status && html`<${Box} paddingLeft=${2} marginTop=${1}><${Text} color=${help.problem ? theme.warn : theme.accent}>${help.spinner ?? "✦"} ${help.status}<//><//>`}
            ${preview && html`<${Box} paddingLeft=${2}><${Text} dimColor>${preview}<//><//>`}
            ${duplicate && step === "line" && html`<${Box} paddingLeft=${2}><${Text} color=${theme.warn}>${t("add.duplicateCard", { front: duplicate.front, deck: deck.name })}<//><//>`}
          <//>
        `}
        ${step === "pick" &&
        html`
          <${Box} marginTop=${1}>
            <${Choice}
              options=${[...decks.map((d) => ({ label: d.name, note: t("count.cards", { count: d.cards }) })), { label: t("decks.newDeck") }]}
              selected=${picked}
              onMove=${setPicked}
              onPick=${pickDeck}
              onCancel=${finish}
            />
          <//>
        `}
        ${step === "kind" &&
        html`
          <${Box} flexDirection="column" marginTop=${1}>
            <${Text} bold>${t("add.kindQuestion", { deck: naming.name })}<//>
            <${Box} marginTop=${1}>
              <${Choice}
                options=${DECK_KINDS.map((kind) => ({ label: t(`add.kinds.${kind}.label`), note: t(`add.kinds.${kind}.note`) }))}
                selected=${naming.selected}
                onMove=${(selected) => setNaming((n) => ({ ...n, selected }))}
                onPick=${(index) => startDeck(naming.name, DECK_KINDS[index])}
                onCancel=${() => (clearField(naming.name), setNaming(null), setStep("deck"))}
              />
            <//>
          <//>
        `}
        ${step === "direction" &&
        sample &&
        html`
          <${Box} flexDirection="column" marginTop=${1}>
            <${Text} bold>${t("add.directionQuestion", { deck: deck.name })}<//>
            <${Box} marginTop=${1}>
              <${Choice}
                options=${[
                  { label: `${label(sample.front)} → ?`, note: t("add.youType", { answer: label(answers(sample.back)) }) },
                  { label: `${label(answers(sample.back))} → ?`, note: t("add.youType", { answer: label(sample.front) }) },
                  { label: t("add.bothWays"), note: t("add.bothWaysNote") }
                ]}
                selected=${direction}
                onMove=${setDirection}
                onPick=${(index) => {
                  if (!picking.current) pickedByChoice.current = true;
                  pickDirection(index);
                }}
                onCancel=${() => {
                  if (!picking.current) pickedByChoice.current = true;
                  pickDirection(0);
                }}
              />
            <//>
            ${langs && html`<${Box} marginTop=${1}><${Text} dimColor>${isKnown(langs.front) || isKnown(langs.back) ? t("add.languagesLine", { pair: pairText(langs) }) : t("add.languagesSoon")}<//><//>`}
            ${langs?.learning && html`<${Text} color=${langs.learning.sure ? undefined : theme.warn} dimColor=${langs.learning.sure}>${t("add.learningLine", { language: languageName(langs.learning.lang) })}<//>`}
            ${langs?.learning && !langs.learning.sure && html`<${Text} color=${theme.warn}>${t("add.learningGuess")}<//>`}
            <${Box} marginTop=${langs ? 0 : 1}><${Text} dimColor>${t("add.directionLater")}<//><//>
          <//>
        `}
        ${(step === "review" || step === "fix") &&
        pasted &&
        html`
          <${Box} flexDirection="column" marginTop=${1}>
            ${pasted.ai
              ? html`<${Box} flexDirection="column">
                  ${pasted.ai.writing
                    ? html`<${Text} color=${theme.accent}>${SPIN[spin % SPIN.length]} ${t("add.ai.request", { request: cutToWidth(pasted.ai.request, Math.max(16, panel - 40)) })} · ${pasted.items.length ? t("add.ai.writing", { provider: providerName(ai.provider), count: pasted.items.length }) : t("add.ai.writingStart", { provider: providerName(ai.provider) })}<//>`
                    : html`<${Text}>${t("add.ai.request", { request: cutToWidth(pasted.ai.request, Math.max(16, panel - 40)) })} · ${t("add.ai.listSummary", { count: pasted.items.length, kept: ready })}<//>`}
                  ${pasted.ai.problem && html`<${Text} color=${theme.warn}>${pasted.ai.problem}<//>`}
                <//>`
              : html`<${Text}>${t("add.paste.summary", { lines: pasted.total, count: ready })}${shownPaste.some((item) => item.issue && !item.dropped) ? t("add.paste.attention", { count: shownPaste.filter((item) => item.issue && !item.dropped).length }) : ""}<//>`}
            <${Box} flexDirection="column" marginTop=${1}>
              ${shownPaste.slice(firstRow, firstRow + PASTE_ROWS).map((item, i) => {
                const index = firstRow + i;
                const on = index === pasted.selected && step === "review";
                // a suggestion not kept (yet) is a plain circle, not a line crossed out
                const mark = item.ai ? (item.issue ? "!" : item.dropped ? "○" : "✓") : item.dropped ? "✗" : item.issue ? "!" : "✓";
                const color = item.issue && (item.ai || !item.dropped) ? theme.warn : item.dropped ? undefined : theme.good;
                const crossed = item.dropped && !item.ai;
                const showIssue = item.issue && (item.ai || !item.dropped);
                return html`
                  <${Box} key=${index} flexDirection=${narrow && showIssue ? "column" : "row"}>
                    <${Box}>
                    <${Box} flexShrink=${0}>
                      <${Text} color=${on ? theme.accent : undefined}>${on ? "❯ " : "  "}<//>
                      <${Text} color=${color} dimColor=${item.dropped && !item.issue}>${mark} <//>
                    <//>
                    <${Box} flexGrow=${1}><${Text} dimColor=${item.dropped} strikethrough=${crossed} wrap="truncate-end">${item.fields.cloze ? plainFront(item.fields.front) : item.fields.back.length ? `${item.fields.front} = ${answers(item.fields.back)}${item.fields.example ? "  " : ""}` : item.fields.front}${item.fields.example && !item.fields.cloze ? html`<${Text} dimColor>${item.fields.example}<//>` : ""}<//><//>
                    <//>
                    ${showIssue && html`<${Box} flexShrink=${0} marginLeft=${narrow ? 4 : 0}><${Text} color=${theme.warn}>${narrow ? "" : "  "}${t(`add.paste.issues.${item.issue}`)}<//><//>`}
                  <//>
                `;
              })}
            <//>
            ${pasted.items.length > PASTE_ROWS && html`<${Text} dimColor>${t("add.paste.position", { at: pasted.selected + 1, count: pasted.items.length })}<//>`}
            ${pasted.confirm && html`<${Box} marginTop=${1}><${Text} color=${theme.warn}>${t(pasted.ai ? "add.ai.confirm" : "add.paste.confirm", { count: ready })}<//><//>`}
          <//>
        `}
        ${error && html`<${Box} marginTop=${1}><${Text} color=${theme.bad}>${error}<//><//>`}
      <//>
      <${Box} paddingX=${1}>
        <${KeyHints}
          text=${step === "direction"
            ? t("keyHints.directionPick", { choose: t("choice.keys") })
            : step === "pick" || step === "kind"
            ? choiceHints("cancel")
            : step === "deck"
            ? t("keyHints.addName")
            : step === "review"
              ? pasted?.ai
                ? t(!pasted.items.length ? "keyHints.aiWaiting" : ready ? "keyHints.aiReview" : "keyHints.aiReviewNone", { count: ready })
                : t("keyHints.pasteReview", { count: ready })
              : step === "fix"
                ? t("keyHints.pasteFix")
                : step === "back"
                  ? (help.ghost ? `${t("keyHints.takeSuggestion")} · ` : "") + t("keyHints.addBack")
                  : asking
                    ? t("keyHints.askList")
                    : `${help.ghost ? t("keyHints.takeSuggestion") : t("keyHints.tabPart")} · ${editing ? t("keyHints.addFixing") : added.length ? t("keyHints.addMore") : t("keyHints.addFirst")}`}
        />
      <//>
    <//>
  `;
}

const PAUSE_MS = 350; // typing stops this long before a suggestion is asked for
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const STOPPING = new Set(["noKey", "badKey", "noModel", "noCredit", "offline", "offlineLocal"]); // no point asking again in this /add

// Suggestions for the card being typed: once its front is followed by " = " (or on the back's own
// field), the model is asked for the back and an example, shown dimmed after what's typed (`ghost`).
// It goes away as soon as the typing no longer matches it; every key cancels a request in flight.
// The ghost is one part at a time: Tab takes the back, then the example. → { ghost, status, spinner, problem }
function useAssist({ ai, actions, deck, step, typed, draft, added }) {
  const [answers, setAnswers] = useState({}); // front → suggestion line ("" for nothing usable)
  const [asking, setAsking] = useState(null); // the front asked about now
  const [problem, setProblem] = useState("");
  const context = useRef(null); // { deck, languages, cards } of the deck being added to
  const [spin, setSpin] = useState(0);
  const stopped = useRef(false);

  // what's typed → the front to ask about, and the text the suggestion follows
  const target = (() => {
    if (!ai || !deck || stopped.current) return null;
    if (step === "back" && draft && !draft.cloze && !typed.includes(" // ")) return { front: draft.front, base: "" };
    if (step !== "line" || typed.startsWith("?")) return null; // "?…" asks for a list
    const at = typed.indexOf(" = ");
    if (at < 1 || typed.includes(" // ") || typed.indexOf(" = ", at + 3) >= 0) return null;
    const fields = parseLine(typed.slice(0, at));
    return fields.front && !fields.cloze ? { front: fields.front, base: typed.slice(0, at + 3) } : null;
  })();
  const front = target?.front ?? null;

  useEffect(() => {
    if (!front || front in answers) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setAsking(front);
      try {
        if (context.current?.deck !== deck.name) {
          const [languages, cards] = await Promise.all([actions.languagesOf(deck.name).catch(() => ({})), actions.cardsIn(deck.name).catch(() => [])]);
          context.current = { deck: deck.name, languages, cards };
        }
        const cards = [...context.current.cards, ...added];
        const found = await suggestCard(ai, { front, languages: context.current.languages, cards, signal: controller.signal });
        setProblem("");
        setAnswers((all) => ({ ...all, [front]: found ? found.back.join("; ") + (found.example ? ` // ${found.example}` : "") : "" }));
      } catch (err) {
        if (controller.signal.aborted) return;
        if (STOPPING.has(err.code)) stopped.current = true;
        setProblem(err.message);
      } finally {
        setAsking((now) => (now === front ? null : now));
      }
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [front, deck?.name]);

  const waiting = Boolean(ai && front && asking === front);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setSpin((n) => n + 1), 100);
    return () => clearInterval(timer);
  }, [waiting]);

  // what was suggested for a front → { back, example } (null: nothing)
  const suggestionFor = (asked) => (answers[asked] ? parseBack(answers[asked]) : null);
  if (!ai) return { ghost: "", status: "", problem: false, suggestionFor };
  const line = target && answers[target.front] ? target.base + answers[target.front] : "";
  const rest = line && line.length > typed.length && line.toLowerCase().startsWith(typed.toLowerCase()) ? line.slice(typed.length) : "";
  const cut = rest.indexOf(" // ");
  const ghost = cut > 0 ? rest.slice(0, cut) : rest; // the back first; its example once the back is in
  const name = providerName(ai.provider);
  const common = { ghost, front, suggestionFor };
  if (problem) return { ...common, status: problem, problem: true };
  if (ghost) return { ...common, status: t(ghost.startsWith(" // ") ? "add.ai.example" : "add.ai.suggested", { provider: name }), problem: false };
  if (waiting) return { ...common, status: t("add.ai.thinking", { provider: name }), spinner: SPIN[spin % SPIN.length], problem: false };
  return { ...common, status: "", problem: false };
}
