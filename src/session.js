import { isKnown } from "./language.js";
import { t as say } from "./i18n.js"; // `t` and `text` are taken here (the clock, an answer)
import { blankGap, plainFront } from "./cardline.js";
import { ALMOST, closestCandidate, judge, normalize, withoutNote } from "./judge.js";
import { addVacation, applyAnswer, applyCaughtUp, markWorkWaiting, applyOverrule, calendarMonth, cancelVacations, dropElement, ensureProgress, markBadgesSeen, missedOn, noteWeekends, recordMiss, snapshot, undoMiss, unseenBadges, vacationInfo } from "./progress.js";
import { describeDue, grade, intervalDays, itemKey, NEW_PER_DAY, newToday, nextDueAt, pickNext, Rating, ratingFor, startOfTomorrow, isNew } from "./scheduler.js";
import { recordAnswer, saveState, STATE_VERSION } from "./store.js";
import { createTipDeck } from "./tips.js";
import { dayKey } from "./dates.js";
import { parsePause } from "./pause.js";
import { formatRange } from "./vacation.js";


// the tag on the card's border: the deck's name (language codes like "DE → UK" read as countries)
function labelOf(deck) {
  return deck?.name ?? "";
}
const COMBO_CHEER_EVERY = 5;

// Pronunciation reads the side in the language you're learning in this deck (learningSide), whichever way
// the card asks: the answer (a cloze card: its whole sentence), or the question. Nothing in a deck that
// isn't for a language. `answer`: the right answer you gave (one of several), read instead of the first.
export function toSpeak(question, answer = null) {
  const lang = question.learningLanguage;
  if (question.tour || !lang) return null;
  const cloze = question.direction.startsWith("c");
  const given = answer && question.expected.includes(answer) ? answer : question.expected[0];
  if (question.answerLanguage === lang) return { text: cloze ? plainFront(question.word.word) : given, lang };
  // a cloze card's prompt is its sentence with a gap: nothing to read there
  if (!cloze && question.promptLanguage === lang) return { text: question.prompt.split(" / ")[0], lang };
  return null;
}

// Quiz logic without any I/O of its own: words, settings and persistence are injected, the UI only renders what this returns.
// `loadAllWords` → [{ words, deck }] for every deck of yours: "all done for today" means the whole library.
// the days until a card comes back (0: minutes away, still being learned), and the days a clean answer
// would have given it; null when the difference isn't worth a line (a day or two, or under a quarter)
function heldBack(entry, would) {
  const [days, wouldDays] = [intervalDays(entry), intervalDays(would)];
  const worth = days === 0 ? wouldDays > 0 : wouldDays - days >= 2 && wouldDays >= days * 1.25;
  return worth ? { days, would: wouldDays } : null;
}

export function createSession({ loadWords, loadAllWords, state, getSettings, save = saveState, now = Date.now, tipDeck = createTipDeck({ state }) }) {
  // every use notes how weekends are set today, so days already past keep the setting they had
  const rules = () => {
    const { skipWeekends } = getSettings();
    noteWeekends(state, skipWeekends, now());
    return { skipWeekends };
  };
  const totals = { asked: 0, correct: 0, combo: 0 };
  let lastNoteId = null;
  let inTour = false; // the tour teaches one thing per card; tips on top of that are too much
  let lastWrong = null; // the latest wrong answer, until the next question: /correct can still overrule it
  let current = { words: [], deck: null }; // the deck the last question came from

  // Cards that came in from outside since the last question (`dracosh add` in another window), for a
  // line under the next one. Changes made in this window (`quietly`) and a switch to another deck say nothing.
  let known = null; // { deck, ids }: the cards of the last question's deck(s)
  let quiet = true;
  function arrivals(words, deck) {
    const before = known;
    known = { deck: deck?.name, ids: new Set(words.map((word) => word.noteId)) };
    const fresh = quiet || !before || before.deck !== deck?.name || deck?.tour ? [] : words.filter((word) => !before.ids.has(word.noteId));
    quiet = false;
    if (!fresh.length) return null;
    // today's new cards used up: these wait for tomorrow
    return { deck: deck.name, fronts: fresh.map((word) => plainFront(word.word)), later: newToday(state, now()) >= NEW_PER_DAY };
  }

  // When nothing is waiting in any of your decks before tomorrow, the day is done → { done, cheers }
  async function settleDay() {
    const decks = loadAllWords ? await loadAllWords() : [current].filter((d) => !d.deck?.tour);
    const t = now();
    let nextDue = null;
    for (const { words, deck } of decks) {
      const directions = directionsOf(deck);
      if (pickNext({ words, state, now: t, directions })) {
        markWorkWaiting(ensureProgress(state, t), dayKey(t));
        return { done: false, cheers: [] };
      }
      const due = nextDueAt({ words, state, now: t, directions });
      if (due !== null && due < startOfTomorrow(t)) return { done: false, cheers: [] };
      if (due !== null && (nextDue === null || due < nextDue)) nextDue = due;
    }
    const { cheers } = applyCaughtUp(state, { goal: getSettings().dailyGoal, rules: rules(), now: t, nextDue });
    await save(state);
    return { done: true, cheers };
  }

  // when the deck's next card is due, if nothing is waiting in it right now (null: something is)
  function upNext() {
    const { words, deck } = current;
    if (deck?.tour || pickNext({ words, state, now: now(), directions: directionsOf(deck) })) return null;
    return nextDueAt({ words, state, now: now(), directions: directionsOf(deck) });
  }

  async function next() {
    const { words, deck } = await loadWords();
    current = { words, deck };
    inTour = Boolean(deck?.tour);
    const arrived = arrivals(words, deck);
    const item = pickNext({ words, state, now: now(), lastNoteId, directions: directionsOf(deck), tour: deck?.tour });
    if (item && !deck?.tour) markWorkWaiting(ensureProgress(state, now()), dayKey(now())); // not a rest day after all
    // nothing to ask is a normal state, not an error: the UI shows a way on (a finished tour, a new
    // deck) or when the next card is due. Done with everything for today counts as the daily goal.
    if (!item) {
      // new cards held back by the daily limit, so "all done" doesn't hide them (a card already asked
      // the other way round isn't new)
      const heldNew = deck?.tour ? 0 : words.filter((word) => isNew(word, state, directionsOf(deck))).length;
      const empty = { empty: true, tour: Boolean(deck?.tour), count: words.length, nextDue: null, cheers: [], dayDone: false, heldNew, arrived };
      if (!deck?.tour && words.length) {
        empty.nextDue = nextDueAt({ words, state, now: now(), directions: directionsOf(deck) });
        const day = await settleDay();
        empty.cheers = day.cheers;
        empty.dayDone = day.done; // false: this deck is done, but another one still has cards today
      }
      const message = deck?.tour ? say("quiz.empty.tourTitle") : words.length ? say("quiz.empty.laterTitle") : say("quiz.empty.noCardsTitle", { deck: deck?.name });
      throw Object.assign(new Error(message), empty);
    }
    lastNoteId = item.word.noteId;
    lastWrong = null;
    const from = item.word.deck ?? deck; // decks practised together: the card's own deck

    const forward = item.direction === "en-pl";
    const gap = item.direction.startsWith("c") ? Number(item.direction.slice(1)) - 1 : null;
    const [prompt, expected] =
      gap !== null
        ? [blankGap(item.word.word, gap), [item.word.cloze[gap]]]
        : forward
          ? [item.word.word, item.word.translations]
          : [item.word.translations.join(" / "), [item.word.word]];
    return {
      word: item.word,
      direction: item.direction,
      label: labelOf(from),
      prompt,
      expected,
      // a cloze card's back is a hint under the sentence ("Cieszę się na to")
      context: gap !== null ? item.word.translations.join(" / ") : "",
      // what the answer is written in, when the deck's languages are known: its own spellings count
      answerLanguage: (forward ? from?.languages?.back : from?.languages?.front) ?? null,
      promptLanguage: (forward ? from?.languages?.front : from?.languages?.back) ?? null,
      learningLanguage: from?.learning?.lang ?? null,
      wordCount: words.length,
      arrived, // { deck, fronts, later } or null
      tour: Boolean(deck?.tour) // the tour marks what to type with `backticks`
    };
  }

  // Each deck decides which way it's asked (picked after its first card): front to back ("2 + 2" → "4"),
  // back to front (a definition shown, its term typed), or both. The front-to-back direction is keyed
  // "en-pl" internally, whatever the languages; a cloze card's gaps ("c1", "c2"…) come with the card.
  function directionsOf(deck) {
    return deck?.directions === "forward" ? ["en-pl"] : deck?.directions === "backward" ? ["pl-en"] : ["en-pl", "pl-en"];
  }

  // A typed answer, checked. (An empty one is a reveal: see reveal and selfGrade.)
  async function answer(question, text, { hinted = false } = {}) {
    const key = itemKey(question.word.noteId, question.direction);
    // answers you once declared right (/correct) count for this card from now on
    const candidates = [...question.expected, ...(state.accepted?.[key] ?? [])];
    const options = { lang: question.answerLanguage, otherLang: question.promptLanguage, learning: question.learningLanguage ?? null };
    let result = judge(text, candidates, options);
    // a word from another card of yours isn't a typo of this one
    if (result === "typo") {
      const words = await wordsLike(question);
      result = judge(text, candidates, { ...options, isWord: (word) => words.has(word) });
    }
    return record(question, { result, text, hinted });
  }

  // The answers of your other cards in the language this one is answered in (when that isn't known: the
  // same side of the same deck), normalized; a note in brackets left out
  async function wordsLike(question) {
    const lang = isKnown(question.answerLanguage) ? question.answerLanguage : null;
    const add = (text) => words.add(normalize(withoutNote(text) ?? text));
    const decks = lang && loadAllWords ? await loadAllWords().catch(() => [current]) : [current];
    const words = new Set();
    for (const { words: cards, deck } of decks) {
      const own = lang ? deck?.languages : null;
      for (const card of cards) {
        if (card.noteId === question.word.noteId || card.cloze) continue;
        if (!lang && card.deck?.name !== question.word.deck?.name) continue; // decks practised together: its own only
        const { front, back } = card.deck?.languages ?? own ?? {};
        const forward = question.direction !== "pl-en";
        if (lang ? front === lang : !forward) add(card.word);
        if (lang ? back === lang : forward) card.translations.forEach(add);
      }
    }
    return words;
  }

  // An empty Enter shows the answer and nothing is written yet: you say whether you knew it (selfGrade).
  const reveal = (question) => ({ expected: question.expected, example: question.word.example });

  // After a reveal. "Knew it" counts exactly like a typed right answer: scheduling, goal, streak, combo and
  // badges. Long answers can't be typed word for word, and they must be able to earn everything too.
  async function selfGrade(question, knew, { hinted = false } = {}) {
    return { ...(await record(question, { result: knew ? "exact" : "wrong", text: "", hinted })), self: true };
  }

  async function record(question, { result, text, hinted }) {
    const key = itemKey(question.word.noteId, question.direction);
    const correct = result !== "wrong";
    const t = now();
    const before = state.items[key];
    const comboBefore = totals.combo;
    // almost right (an article left out, an umlaut left plain) or a typo counts, but like with a hint
    // the card comes back sooner than after a clean answer: `held` says when, and when it would have
    const almost = ALMOST.includes(result) || result === "typo";
    const rating = ratingFor({ correct, hinted, almost });
    const entry = grade(before, rating, t);
    // a tour card never comes back, so there's nothing to say about when
    const held = rating === Rating.Hard && !question.tour ? heldBack(entry, grade(before, Rating.Good, t)) : null;
    recordAnswer(state, question.word.noteId, question.direction, entry, t, { countNew: !question.tour });

    totals.asked += 1;
    totals.correct += correct ? 1 : 0;
    totals.combo = correct ? totals.combo + 1 : 0;
    lastWrong = correct ? null : { question, text, key, before, comboBefore, hinted, at: t };
    // a blank answer on a tour card just shows it: the tour isn't something to have "missed"
    const prompt = question.context ? `${question.prompt} (${question.context})` : question.prompt; // a cloze gap keeps its hint
    if (!correct && !(question.tour && !text.trim())) recordMiss(state, { key, label: question.label, prompt, expected: question.expected, answer: text, at: t }, t);

    const reward = applyAnswer(state, { result, goal: getSettings().dailyGoal, rules: rules(), combo: totals.combo, now: t });
    const cheers = [...reward.cheers];
    if (correct && totals.combo % COMBO_CHEER_EVERY === 0) cheers.push({ kind: "combo", text: say("cheers.combo", { count: totals.combo }) });

    await save(state);
    // the last card of the day settles it right away, so quitting now doesn't lose the goal
    if (!question.tour) cheers.push(...(await settleDay()).cheers);
    // given/closest feed the per-letter diff the UI shows after a miss or a forgiven typo
    const closest = result === "exact" || !text ? null : closestCandidate(text, [...question.expected, ...(state.accepted?.[key] ?? [])], { lang: question.answerLanguage });
    return { result, held, hinted: hinted && correct, dueIn: describeDue(entry, t), combo: totals.combo, cheers, given: text, closest, nextDue: upNext() };
  }

  // Re-grade the last wrong answer as correct and remember the answer for this card.
  async function overrule() {
    if (!lastWrong) throw new Error(say("errors.nothingToCorrect"));
    const { question, text, key, before, comboBefore, hinted, at } = lastWrong;
    lastWrong = null;

    const entry = grade(before, ratingFor({ correct: true, hinted }), at);
    state.items[key] = entry;
    undoMiss(state, key, at);
    state.accepted ??= {};
    state.accepted[key] = [...(state.accepted[key] ?? []), text];

    totals.correct += 1;
    totals.combo = comboBefore + 1;
    const { cheers } = applyOverrule(state, { goal: getSettings().dailyGoal, rules: rules(), combo: totals.combo, now: at });

    await save(state);
    if (!question.tour) cheers.push(...(await settleDay()).cheers);
    return { result: "exact", overruled: true, accepted: text, dueIn: describeDue(entry, now()), combo: totals.combo, cheers, nextDue: upNext() };
  }

  const canOverrule = () => lastWrong !== null && lastWrong.text.trim() !== ""; // nothing typed, nothing to accept
  const wrongAnswer = () => lastWrong?.text ?? "";

  const stats = () => snapshot(state, { goal: getSettings().dailyGoal, rules: rules(), now: now() });

  const month = (offset) => calendarMonth(state, { offset, rules: rules(), now: now() });
  const missed = (offset) => missedOn(state, { offset, now: now() });

  // "Weekends are rest days" was switched in /settings: kept with today's date, even if you quit now
  async function weekendsChanged() {
    rules();
    await save(state);
  }

  // /pause: a break today (the UI holds it, this returns its length) or days off that keep the
  // streak (saved here). → { snooze?: ms | "off", list?: true, message? }
  async function pause(args) {
    const today = dayKey(now());
    const parsed = parsePause(args, today);
    if (!parsed) throw new Error(say("pause.help"));
    if (parsed.action === "snooze") return { snooze: parsed.ms };
    if (parsed.action === "days") {
      // days off start today at the earliest: missed days can't be turned into days off afterwards
      const from = parsed.from < today ? today : parsed.from;
      if (parsed.to < today) throw new Error(say("pause.past"));
      addVacation(state, from, parsed.to, now());
      await save(state);
      return { message: from === parsed.to ? say("pause.dayOff", { day: formatRange(from, from) }) : say("pause.daysOff", { range: formatRange(from, parsed.to) }) };
    }
    if (parsed.action === "off") {
      cancelVacations(state, now());
      await save(state);
      return { snooze: "off", message: say("pause.off") };
    }
    const { upcoming } = vacationInfo(ensureProgress(state, now()), today);
    return { list: true, message: upcoming.length ? say("pause.list", { ranges: upcoming.map((v) => formatRange(v.from, v.to)).join(", ") }) : say("pause.none", { help: say("pause.help") }) };
  }

  // a tip for the wait between questions; remembering which ones were shown is best-effort
  function nextTip() {
    const tip = tipDeck.next();
    save(state).catch(() => {});
    return tip;
  }

  // progress of cards that are gone (a removed deck) is dropped with them
  async function forget(cardIds) {
    const ids = new Set(cardIds);
    const gone = (key) => ids.has(key.slice(0, key.lastIndexOf(":")));
    for (const key of Object.keys(state.items)) if (gone(key)) delete state.items[key];
    for (const key of Object.keys(state.accepted ?? {})) if (gone(key)) delete state.accepted[key];
    if (state.dormant) state.dormant = state.dormant.filter((key) => !gone(key));
    await save(state);
  }

  // the progress of these cards, as the trash keeps it with a deleted deck: how well each direction is
  // known, answers you declared right, directions resting
  function progressOf(cardIds) {
    const ids = new Set(cardIds);
    const mine = (key) => ids.has(key.slice(0, key.lastIndexOf(":")));
    const pick = (object) => Object.fromEntries(Object.entries(object ?? {}).filter(([key]) => mine(key)));
    return structuredClone({ items: pick(state.items), accepted: pick(state.accepted), dormant: (state.dormant ?? []).filter(mine) });
  }

  // a deck back from the trash: its progress with it
  async function restoreProgress({ items = {}, accepted = {}, dormant = [] } = {}) {
    Object.assign(state.items, items);
    if (Object.keys(accepted).length) state.accepted = { ...state.accepted, ...accepted };
    if (dormant.length) state.dormant = [...new Set([...(state.dormant ?? []), ...dormant])];
    await save(state);
  }

  // A deck is asked another way now (/decks): the directions it no longer asks rest. Their progress stays
  // for when they're back, but doesn't count against mastering the card.
  async function setDirections(cardIds, directions) {
    const asked = new Set(directions === "forward" ? ["en-pl"] : directions === "backward" ? ["pl-en"] : ["en-pl", "pl-en"]);
    const dormant = new Set(state.dormant ?? []);
    for (const id of cardIds) for (const direction of ["en-pl", "pl-en"]) (asked.has(direction) ? dormant.delete : dormant.add).call(dormant, itemKey(id, direction));
    state.dormant = [...dormant];
    await save(state);
  }

  // progress of cards that changed shape (a cloze card fixed into a plain one, a gap removed) is dropped
  async function forgetKeys(keys) {
    for (const key of keys) {
      delete state.items[key];
      delete state.accepted?.[key];
    }
    if (state.dormant) state.dormant = state.dormant.filter((key) => !keys.includes(key));
    await save(state);
  }

  // Reset from /settings (the caller makes a backup first). "progress" starts the game over: badges,
  // streak, stats and the dragon's form and element; your cards and how well you know them stay. "everything"
  // empties the state as on a fresh install, so the egg hatches again.
  async function reset(scope) {
    if (scope === "everything") {
      for (const key of Object.keys(state)) delete state[key];
      Object.assign(state, { version: STATE_VERSION, items: {}, newToday: { date: "", count: 0 } });
    } else {
      delete state.progress;
      delete state.tips;
    }
    totals.combo = 0;
    lastWrong = null;
    await save(state);
  }

  // the hatching intro plays once ever: on a brand-new state that has never answered anything
  const isFirstRun = () => !state.hatched && Object.keys(state.items).length === 0;

  // the welcome follows the hatching (languages, then a way to start); `welcome` is its step to come
  // back to, so a welcome left halfway goes on there next time
  async function markHatched() {
    state.hatched = true;
    state.welcome = "language";
    await save(state);
  }
  const welcomeStep = () => state.welcome ?? null;
  async function setWelcomeStep(step) {
    if (step) state.welcome = step;
    else delete state.welcome;
    await save(state);
  }

  async function defaultLook() {
    dropElement(state, now());
    await save(state);
  }

  // /badges: the ones won since it was last opened, which light up one by one; opening it marks them seen
  async function openBadges() {
    const fresh = unseenBadges(state, now());
    if (fresh.length) {
      markBadgesSeen(state, now());
      await save(state);
    }
    return fresh;
  }

  // cards added (or a direction switched on): there's work today, whether or not it's asked yet, so a
  // quiet stretch ends here
  async function workAdded() {
    markWorkWaiting(ensureProgress(state, now()), dayKey(now()));
    await save(state);
    await settleDay(); // nothing askable after all (a direction switched off): the quiet stretch goes on
  }

  return { totals, next, weekendsChanged, quietly: () => (quiet = true), answer, workAdded, reveal, selfGrade, setDirections, forgetKeys, progressOf, restoreProgress, overrule, canOverrule, wrongAnswer, stats, month, missed, nextTip, pause, isFirstRun, markHatched, welcomeStep, setWelcomeStep, openBadges, defaultLook, forget, reset, inTour: () => inTour };
}
