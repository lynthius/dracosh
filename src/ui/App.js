import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Box, useApp, useInput, useStdout } from "ink";
import { commandsFor } from "../commands.js";
import { accentMarks, diffChars } from "../diff.js";
import { ALMOST } from "../judge.js";
import { toSpeak } from "../session.js";
import { AnswerInput } from "./AnswerInput.js";
import { Header } from "./Header.js";
import { setLanguage, t } from "../i18n.js";
import { applyTheme, Bar, CardTop, cellWidth, cutToWidth, html, KeyHints, Marked, Text, theme, Typewriter, linesIn, usePanelWidth, useRoomForDragon, useWindow } from "./kit.js";
import { hintTarget, makeHint } from "../hint.js";
import { formatClock, inQuietHours, quietEnd } from "../quiet.js";
import { NEW_PER_DAY, startOfTomorrow } from "../scheduler.js";
import { languageName, setOwnLanguage } from "../language.js";
import { hasFirstWords, sampleCard } from "../firstwords.js";
import { formatDay } from "../vacation.js";
import { dayKey } from "../dates.js";
import { shouldShowTip } from "../tips.js";
import { sessionLength } from "../settings.js";
import { Badges } from "./Badges.js";
import { Companion } from "./Companion.js";
import { Confetti } from "./Confetti.js";
import { BadgeUnlock, badgeSound } from "./BadgeUnlock.js";
import { DieRoll } from "./DieRoll.js";
import { Evolution } from "./Evolution.js";
import { Hatch } from "./Hatch.js";
import { LanguageSearch } from "./Languages.js";
import { FIRST_WORDS_COUNT, Welcome } from "./Welcome.js";
import { AiSetup } from "./Ai.js";
import { VoiceSetup } from "./Voice.js";
import { AddCard } from "./AddCard.js";
import { ImportScreen } from "./Import.js";
import { Decks } from "./Decks.js";
import { Choice, choiceHints } from "./Choice.js";
import { elementName } from "../progress.js";
import { Trash } from "./Trash.js";
import { Cards, CardsDeckPick } from "./Cards.js";
import { Reset } from "./Reset.js";
import { Help } from "./Help.js";
import { Missed } from "./Missed.js";
import { Settings } from "./Settings.js";
import { Stats } from "./Stats.js";
import { Summary } from "./Summary.js";
import { TheOne } from "./TheOne.js";

const SPINNER = ["⠚", "⠓", "⠋", "⠙"]; // the old braille dots on a 2×2 square: the gap goes round
const TICK_MS = 250; // the steady redraw: slow enough to stay idle for hours, fast enough for the spinner
const SLEEP_AFTER_MS = 3 * 60_000; // no key pressed for this long while waiting → the dragon dozes off
const PAUSED_SLEEP_AFTER_MS = 15_000; // during a pause or quiet hours it nods off again much sooner
const SETTLE_MS = 400; // keys right after a card appears or its answer is revealed are a double press, not a choice
const CHEER_STYLE = {
  goal: { icon: "▪", color: "good" },
  evolve: { icon: "▴", color: "accent" },
  badge: { icon: "✦", color: "warn" },
  combo: { icon: "»", color: "warn" }
}; // colors are theme keys, read when drawn

// /settings and the screens it opens leave the dragon out: the panel is tall, and the dragon moving
// above it would make the terminal redraw the whole screen on every frame in an 80×24 window. The
// quiz keeps to that window too: no blank line under it, the confetti falls before the cheers come,
// and a tip waits for a wait with nothing to cheer.
const SETTINGS_SCREENS = ["settings", "ai", "voice", "reset", "home-language", "dragon-look"];

// Screens that show no clock (no dragon, no countdown) aren't redrawn by it: a screen taller than the
// window is redrawn by clearing the terminal, scrollback included, and four times a second that makes
// the window flicker and jump back down when you scroll (Terminal.app at its default 80×24)
const STILL_SCREENS = ["help", "companion", "stats", "badges", "missed"];
const CHECK_EVERY_MS = 60_000;

const ROWS_FOR_ADD = 40; // /add with the dragon, the cards just added and AI help under the field
const ROWS_FOR_MENU = 42; // the quiz with the whole "/" menu under a long verdict

const QUIET_NIGHT_UNTIL = 7; // o'clock: no "new card" sound before then when a day's cards come in

function clock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// your answer with every letter judged: green lined up with the expected word, underlined didn't
function AnswerDiff({ given, closest }) {
  const parts = diffChars(given, closest, { gaps: true });
  if (parts.every((p) => p.ok)) return null; // the same letters after all: nothing to mark
  return html`
    <${Text}>
      <${Text} dimColor>${t("quiz.youWrote")}<//>
      ${parts.map((p, i) => html`<${Text} key=${i} color=${p.missing ? theme.bad : p.ok ? theme.good : theme.text} underline=${!p.ok && !p.missing}>${p.ch}<//>`)}
    <//>
  `;
}

// the right answers after one written without its accents, the letters you wrote plain underlined: jabłko
function AccentedAnswers({ expected, given, closest }) {
  return expected.map((answer, i) => {
    const marks = answer === closest ? accentMarks(given, answer) : null;
    return html`
      <${Text} key=${i}>
        ${i > 0 ? " / " : ""}${marks ? marks.map((p, k) => html`<${Text} key=${k} underline=${!p.ok}>${p.ch}<//>`) : answer}
      <//>
    `;
  });
}

// "The card comes back in a few minutes, not in 2 days." Two months and more are said in months.
const comesBack = (days) => (days < 1 ? t("quiz.almost.soon") : days < 60 ? t("quiz.almost.days", { count: days }) : t("quiz.almost.months", { count: Math.round(days / 30) }));
const heldText = (held) => (comesBack(held.days) === comesBack(held.would) ? null : t("quiz.almost.held", { now: comesBack(held.days), would: comesBack(held.would) }));

function Verdict({ outcome, question }) {
  const wrong = outcome.result === "wrong";
  const showDiff = outcome.closest && outcome.given && !outcome.overruled && (wrong || outcome.result === "typo");
  // a typo, an "almost" or a hint: the card comes back sooner, said on a line of its own
  const held = outcome.held ? heldText(outcome.held) : null;
  return html`
    <${Box} flexDirection="column">
      <${Text} color=${wrong ? theme.bad : theme.good} bold>${wrong ? "✗" : "✓"} ${outcome.result === "accent" || outcome.result === "umlaut" || outcome.result === "article-umlaut" ? html`<${AccentedAnswers} expected=${question.expected} given=${outcome.given} closest=${outcome.closest} />` : question.expected.join(" / ")}${outcome.result === "typo" ? t("quiz.closeEnough") : ""}${question.word.ai ? html`<${Text} color=${theme.accent} bold=${false}> ✦<//>` : ""}<//>
      ${ALMOST.includes(outcome.result) && html`<${Text} color=${theme.warn}>${t(`quiz.almost.${outcome.result}`)}<//>`}
      ${showDiff && html`<${AnswerDiff} given=${outcome.given} closest=${outcome.closest} />`}
      ${question.word.example && html`<${Box} marginTop=${1}>${question.tour ? html`<${Marked} dimColor text=${question.word.example} />` : html`<${Text} dimColor italic>“${question.word.example}”<//>`}<//>`}
      ${wrong && question.word.ai && html`<${Box} marginTop=${1}><${Text} color=${theme.accent}>${t("quiz.fromAi")}<//><//>`}
      ${(outcome.hinted || outcome.overruled || held) &&
      html`
        <${Box} marginTop=${1} flexDirection="column">
          ${outcome.hinted && html`<${Text} dimColor>${t("quiz.hintUsed")}<//>`}
          ${held && html`<${Text} dimColor>${held}<//>`}
          ${outcome.overruled && html`<${Text} color=${theme.good}>${t("quiz.countedCorrect")}${question.tour ? "" : t("quiz.acceptedFromNow", { answer: outcome.accepted })}<//>`}
        <//>
      `}
    <//>
  `;
}

// the answer shown after an empty Enter, and the question that follows: did you know it?
function Revealed({ question, nudge }) {
  return html`
    <${Box} flexDirection="column">
      <${Text} color=${theme.accent} bold>${question.expected.join(" / ")}${question.word.ai ? html`<${Text} bold=${false}> ✦<//>` : ""}<//>
      ${question.word.example && html`<${Box} marginTop=${1}>${question.tour ? html`<${Marked} dimColor text=${question.word.example} />` : html`<${Text} dimColor italic>“${question.word.example}”<//>`}<//>`}
      <${Box} marginTop=${1}>
        <${Text} bold>${t("quiz.didYouKnow")}  <//>
        <${Text} color=${nudge ? theme.warn : theme.text} bold=${nudge}>${t("quiz.gradeKeys")}<//>
      <//>
    <//>
  `;
}

const BADGE_FIRST_MS = 400; // after the answer's own sound
const BADGE_STAGGER_MS = 700; // several badges at once light up one after another

function Cheers({ cheers, play }) {
  const lines = cheers.filter((cheer) => cheer.kind !== "badge");
  const badges = cheers.filter((cheer) => cheer.kind === "badge");
  return html`
    <${Box} flexDirection="column" paddingX=${1} marginTop=${1}>
      ${lines.map((cheer, i) => {
        const style = CHEER_STYLE[cheer.kind] ?? CHEER_STYLE.combo;
        return html`<${Text} key=${i} color=${theme[style.color]} bold>${style.icon} ${cheer.text}<//>`;
      })}
      ${badges.map((badge, i) => html`<${BadgeUnlock} key=${badge.id} ...${badge} delay=${BADGE_FIRST_MS + i * BADGE_STAGGER_MS} sound=${badgeSound(i)} play=${play} />`)}
    <//>
  `;
}

// "at 14:30", "tomorrow", "on 14 Oct"
function whenDue(at, now) {
  const tomorrow = startOfTomorrow(now);
  if (at < tomorrow) return t("quiz.when.at", { time: formatClock(at) });
  return at < startOfTomorrow(tomorrow) ? t("quiz.when.tomorrow") : t("quiz.when.on", { day: formatDay(dayKey(at)) });
}

// what the quiz shows when the deck has nothing to ask: no countdown, just the way on
function EmptyDeck({ deck, tour, count, nextDue, dayDone, heldNew = 0, now, width }) {
  const [title, next] = tour
    ? [t("quiz.empty.tourTitle"), t("quiz.empty.tourNext")]
    : !count
      ? [t("quiz.empty.noCardsTitle", { deck }), t("quiz.empty.noCardsNext")]
      : nextDue >= startOfTomorrow(now) && !dayDone
        ? [t("quiz.empty.deckDoneTitle", { deck }), t("quiz.empty.deckDoneNext", { when: whenDue(nextDue, now) })]
        : nextDue >= startOfTomorrow(now)
        ? [t("quiz.empty.dayDoneTitle"), t(heldNew > 0 ? "quiz.empty.dayDoneHeldNext" : "quiz.empty.dayDoneNext", { when: whenDue(nextDue, now) })]
        : [t("quiz.empty.laterTitle"), t("quiz.empty.laterNext", { when: whenDue(nextDue, now) })];
  return html`
    <${Box} flexDirection="column" width=${width}>
      <${CardTop} label=${deck} width=${width} color=${theme.accent} />
      <${Box} flexDirection="column" borderStyle="round" borderTop=${false} borderColor=${theme.accent} paddingX=${2} paddingY=${1}>
        <${Text} bold>${title}<//>
        <${Text}>${next}<//>
        ${!tour && heldNew > 0 && html`<${Box} marginTop=${1}><${Text} dimColor>${t("quiz.empty.newTomorrow", { count: heldNew, max: NEW_PER_DAY })}<//><//>`}
      <//>
    <//>
  `;
}

// /companion → the default look: asked first, since the element can't come back; `problem` is a failed save
function DragonLook({ element, problem = "", onConfirm, onClose }) {
  const width = usePanelWidth();
  const [selected, setSelected] = useState(1);
  return html`
    <${Fragment}>
      <${Box} flexDirection="column" borderStyle="round" borderColor=${theme.bad} paddingX=${2} width=${width}>
        <${Text} bold color=${theme.bad}>${t("settings.lookQuestion")}<//>
        <${Text} dimColor>${t("settings.lookNote", { element: elementName(element) })}<//>
        <${Box} marginTop=${1}><${Choice} options=${[{ label: t("settings.lookYes"), danger: true }, { label: t("settings.lookNo") }]} selected=${selected} onMove=${setSelected} onPick=${(i) => (i === 0 ? onConfirm() : onClose())} onCancel=${onClose} /><//>
        ${problem && html`<${Text} color=${theme.bad}>${problem}<//>`}
      <//>
      <${Box} paddingX=${1}><${KeyHints} text=${choiceHints("cancel")} /><//>
    <//>
  `;
}

const COUNTDOWN_BAR = 14;
const MIN_COUNTDOWN_BAR = 4;

// "⠋ ━━━━━━  next card in 9:59" on one line: in a narrow window the bar gets shorter, then goes
function Countdown({ frame, left, of, width }) {
  const text = t("quiz.nextCardIn", { time: clock(left) });
  const bar = Math.min(COUNTDOWN_BAR, width - 2 - cellWidth(text));
  return html`
    <${Text}>
      <${Text} color=${theme.accent}>${frame} <//>
      ${bar >= MIN_COUNTDOWN_BAR && html`<${Bar} value=${left} max=${of} width=${bar} color=${theme.countdown} />`}
      <${Text} dimColor>${bar >= MIN_COUNTDOWN_BAR ? text : text.trimStart()}<//>
    <//>
  `;
}

// cards from `dracosh add` in another window: "+ 2 new cards in Hiszpański: el perro, la mesa", on one line
function arrivedLine({ deck, fronts, later }, width) {
  const key = later ? "quiz.arrivedLater" : "quiz.arrived"; // (today's new cards used up: they come tomorrow)
  const room = Math.max(12, width - 2 - cellWidth(t(key, { count: fronts.length, deck, cards: "" })));
  return t(key, { count: fronts.length, deck, cards: cutToWidth(fronts.join(", "), room) });
}

function TipBox({ tip, width }) {
  return html`
    <${Box} flexDirection="column" paddingX=${1} marginTop=${1} width=${width}>
      <${Text} color=${theme.accent}>${t("quiz.tip", { cat: tip.cat })}<//>
      <${Typewriter} text=${tip.text} dimColor />
    <//>
  `;
}

// `library` holds the /add actions (src/manage.js) and `onSwitchDeck` points the session at another
// deck; the preview gallery passes neither.
// `initialMix`: the decks practised together this run (null with --deck, while settings keep the saved ones)
export function App({ session, deck: initialDeck, initialSettings, initialMix, alerts, persistSettings, onExit, library, onSwitchDeck, onMix, waiting = null, watchLibrary = null }) {
  const { exit: exitApp } = useApp();
  const exit = onExit ?? exitApp; // the preview gallery runs the quiz as a scene and takes quitting back to its menu
  const { stdout } = useStdout();
  const [settings, setSettings] = useState(initialSettings);
  applyTheme(settings.theme, settings.colors); // before anything below reads a color; a change in /settings repaints all
  const [deck, setDeck] = useState(initialDeck);
  const [mix, setMix] = useState(initialMix !== undefined ? initialMix : (initialSettings.mix ?? null)); // decks practised together: "all", or their names
  const [addNew, setAddNew] = useState(false); // /add opened from "+ New deck" in /decks
  const [cardsDeck, setCardsDeck] = useState(null); // the deck /cards shows (one of several practised together)
  const [addInto, setAddInto] = useState(null); // /add from /cards: straight into that deck
  const [addSuggest, setAddSuggest] = useState(null); // /add from the welcome: a name and an example in your pair
  const [aiFrom, setAiFrom] = useState(null); // "welcome" while AI help is set up for a first deck
  const [importFrom, setImportFrom] = useState(null); // "welcome" when /import was picked there: cancelling goes back
  const [restUntil, setRestUntil] = useState(null); // nothing is waiting until then (after the last card due now)
  const [empty, setEmpty] = useState(null); // { tour, count, nextDue } when there is nothing to ask right now
  // quiz | settings | reset | home-language | add | decks | stats | badges | companion | help | missed | evolve | the-one | die
  // | summary | hatch | welcome
  const [screen, setScreen] = useState(() => (session.isFirstRun() ? "hatch" : session.welcomeStep() ? "welcome" : "quiz"));
  const [welcomeStep, setWelcomeStep] = useState(() => session.welcomeStep() ?? "language");
  const [tourThere, setTourThere] = useState(true); // the welcome offers the tour only while there is one
  const settingsRow = useRef(0); // /settings opens on the row it was left on (Your language comes back to it)
  const [tip, setTip] = useState(null);
  const [phase, setPhase] = useState("loading"); // loading | asking | grading (answer revealed) | waiting | empty
  const [nudge, setNudge] = useState(false); // Enter while grading: the 1/2 keys light up
  const [confirming, setConfirming] = useState(false); // /correct waits for yes or no
  const [question, setQuestion] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const [problem, setProblem] = useState("");
  const [commandMode, setCommandMode] = useState(false); // typing a "/" command between questions
  const [typingCommand, setTypingCommand] = useState(false); // the answer line starts with "/"
  const [notice, setNotice] = useState("");
  const [hintLevel, setHintLevel] = useState(0);
  const [snoozeUntil, setSnoozeUntil] = useState(0);
  const [nextAt, setNextAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [petEvent, setPetEvent] = useState(null); // { kind: "jump" | "shake", at } → a little hop or head-shake
  const [confetti, setConfetti] = useState(false);
  const [evolution, setEvolution] = useState(null); // { from, to, name } while the ceremony plays
  const [freshBadges, setFreshBadges] = useState([]); // won since /badges was last opened; they light up there
  const [ceremonies, setCeremonies] = useState([]); // full-screen moments still to show: "evolve", "the-one"
  const [lastActive, setLastActive] = useState(Date.now()); // last key press or new question: the dragon sleeps after a long gap
  const busy = useRef(false);
  const shownAt = useRef(0); // when the card or its revealed answer appeared (SETTLE_MS)
  const sessionDone = useRef(0); // cards answered in this study session (the "session" rhythm)
  const [sessionWait, setSessionWait] = useState(false); // waiting for Enter, not for the clock
  const asleepRef = useRef(false);
  const bestCombo = useRef(0);
  const settingsRef = useRef(settings);
  const tourSync = useRef(Promise.resolve());
  const deckRef = useRef(deck);
  deckRef.current = deck;
  settingsRef.current = settings;
  const snoozeRef = useRef(0);
  snoozeRef.current = snoozeUntil;

  // when questions may resume: the end of a snooze or of quiet hours, whichever is later; 0 = not paused
  const pauseEnd = (t) => {
    const quiet = settingsRef.current.quiet;
    return Math.max(snoozeRef.current > t ? snoozeRef.current : 0, inQuietHours(t, quiet) ? quietEnd(t, quiet) : 0);
  };

  // `nextDue`: nothing is waiting until then, so the next question waits for it (never sooner than usual).
  // In a study session Enter asks the next card instead of the clock, until the set number is done.
  // After an answer with something to cheer there's no tip: it would crowd the screen, and it keeps.
  const waitForNext = useCallback((nextDue = null, cheered = false) => {
    const usual = Date.now() + settingsRef.current.everyMs;
    const length = sessionLength(settingsRef.current.rhythm);
    const studying = settingsRef.current.rhythm !== "minutes" && !nextDue && (length === null || sessionDone.current < length);
    setSessionWait(studying);
    setNextAt(studying ? Infinity : nextDue ? Math.max(nextDue, usual) : usual);
    setRestUntil(nextDue);
    setPhase("waiting");
    setTip(!cheered && !session.inTour() && shouldShowTip(settingsRef.current.tips) ? session.nextTip() : null);
  }, [session]);

  const ask = useCallback(async () => {
    setLastActive(Date.now());
    setPhase("loading");
    setProblem("");
    setNotice("");
    setHintLevel(0);
    setCommandMode(false);
    setTypingCommand(false);
    setConfirming(false);
    try {
      const next = await session.next();
      setQuestion(next);
      if (next.arrived) setNotice(arrivedLine(next.arrived, width));
      setOutcome(null);
      setEmpty(null);
      shownAt.current = Date.now();
      setPhase("asking");
    } catch (err) {
      if (!err.empty) {
        setProblem(err.message);
        return waitForNext();
      }
      setQuestion(null);
      if (err.arrived) setNotice(arrivedLine(err.arrived, width));
      setEmpty({ tour: err.tour, count: err.count, nextDue: err.nextDue, dayDone: err.dayDone, heldNew: err.heldNew });
      setOutcome(err.cheers.length ? { result: "done", cheers: err.cheers } : null);
      if (err.cheers.length) celebrate({ result: "exact", cheers: err.cheers, combo: session.totals.combo });
      setPhase("empty");
    }
  }, [session, waitForNext]);

  useEffect(() => {
    ask();
  }, [ask]);

  // a natural voice that stopped working (key, credit) says so once; words go on in the system's voice
  useEffect(() => {
    alerts.configure({ onVoiceProblem: (message) => setNotice(message) });
    return () => alerts.configure({ onVoiceProblem: null });
  }, [alerts]);

  // one steady clock for the whole app: spinner, countdown, mascot blink and combo flicker
  const still = STILL_SCREENS.includes(screen);
  useEffect(() => {
    if (still) return;
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [still]);
  // a screen with no clock on it wakes only when the next card is due, so it can come on time; the time
  // is looked at every minute, since a sleeping computer stops timers, and a pause or quiet hours
  // push the wake past their end. An empty deck picks up again on the quiz screen only.
  useEffect(() => {
    if (!still || phase !== "waiting" || !Number.isFinite(nextAt)) return;
    const from = Math.max(nextAt, Date.now());
    const wake = Math.max(from, pauseEnd(from));
    let id;
    const check = () => {
      if (Date.now() >= wake) setNow(Date.now());
      else id = setTimeout(check, Math.min(wake - Date.now(), CHECK_EVERY_MS));
    };
    id = setTimeout(check, Math.max(TICK_MS, Math.min(wake - Date.now(), CHECK_EVERY_MS)));
    return () => clearTimeout(id);
  }, [still, phase, nextAt, now]);

  // with nothing to practise, the quiz picks up again by itself once the next card is due
  useEffect(() => {
    if (phase !== "empty" || !empty?.nextDue || screen !== "quiz" || confirming || now < empty.nextDue || pauseEnd(now)) return;
    // a new day's cards are ready from midnight: they wait quietly till morning instead of chiming at night
    if (new Date(now).getHours() >= QUIET_NIGHT_UNTIL) alerts.ask();
    ask();
  }, [now, phase, empty, screen, confirming, ask, alerts]);

  // nothing to practise and a card comes in from another window (`dracosh add`): it's asked right away
  useEffect(() => {
    if (!watchLibrary || phase !== "empty" || screen !== "quiz" || confirming) return;
    return watchLibrary(() => !pauseEnd(Date.now()) && ask()); // (a pause waits: the card comes after it)
  }, [watchLibrary, phase, screen, confirming, ask]);

  useEffect(() => {
    // a /correct question stays open: the next card waits for its answer
    if (phase !== "waiting" || confirming || screen === "summary" || screen === "evolve" || screen === "the-one" || screen === "die") return;
    if (now >= nextAt && !pauseEnd(now)) {
      alerts.ask();
      ask();
    }
  }, [now, phase, nextAt, screen, confirming, ask, alerts]);

  // Esc on an empty line is easy to press by habit: it quits only when pressed twice in a row
  const escArmed = useRef(0);
  const escapeExit = () => {
    if (Date.now() - escArmed.current < 3000) return requestExit();
    escArmed.current = Date.now();
    setNotice(t("quiz.escAgain"));
  };

  // quitting goes through the session summary when there is anything to sum up
  const requestExit = useCallback(() => {
    if (session.totals.asked > 0) return setScreen("summary");
    exit();
  }, [session, exit]);

  // any key wakes a sleeping dragon, with a little start
  useInput(() => {
    if (asleepRef.current) setPetEvent({ kind: "jump", at: Date.now() });
    setLastActive(Date.now());
  });

  // the answer is revealed: you say whether you knew it. 1/2 or ←/→ (AZERTY's digits need Shift, so
  // & and é too); Enter never grades, it only shows the keys again, and so does Esc: twice, it quits
  // with nothing recorded, so the card is still waiting next time
  useInput((input, key) => {
    if (screen !== "quiz" || phase !== "grading" || asleepRef.current || Date.now() - shownAt.current < SETTLE_MS) return;
    if (input === "1" || input === "&" || key.leftArrow) return gradeSelf(false);
    if (input === "2" || input === "é" || key.rightArrow) return gradeSelf(true);
    if (key.return || key.escape) setNudge(true);
    if (key.escape) escapeExit();
  });

  useInput((input, key) => {
    // only the yes key accepts: Enter is too easy to press twice after "/correct" from the menu
    if (screen !== "quiz" || !confirming || asleepRef.current) return;
    const is = (keys) => t(keys).split("|").includes(input.toLowerCase());
    if (is("choice.yesKey")) return overrule();
    if (is("choice.noKey") || key.escape) setConfirming(false);
  });

  useInput((input, key) => {
    if (screen !== "quiz" || (phase !== "waiting" && phase !== "empty") || commandMode || confirming) return;
    if (input === "/") return setCommandMode(true);
    if (input === "q") return requestExit();
    if (key.escape) return escapeExit();
    if (key.return && phase === "waiting" && !busy.current) ask();
  });

  const clearProblem = useCallback(() => {
    setProblem("");
    setNotice("");
  }, []);

  // every graded answer: sound, a hop or a shake, confetti on the daily goal, the evolution ceremony
  function celebrate(result) {
    alerts.result(result.result, { cheers: result.cheers.map((c) => c.kind), combo: result.combo });
    bestCombo.current = Math.max(bestCombo.current, result.combo);
    setPetEvent({ kind: result.result === "wrong" ? "shake" : "jump", at: Date.now() });
    if (result.cheers.some((c) => c.kind === "goal")) setConfetti(true);
    const queue = [];
    if (result.cheers.some((c) => c.kind === "evolve")) {
      const companion = session.stats().companion;
      setEvolution({ from: Math.max(0, companion.index - 1), to: companion.index, name: companion.name, element: companion.element });
      queue.push("evolve");
    }
    if (result.cheers.some((c) => c.id === "dragons-die")) queue.push("die");
    if (result.cheers.some((c) => c.id === "one-ring")) queue.push("the-one");
    if (queue.length) {
      setConfetti(false); // a ceremony takes the screen: the cheers show when it's over
      setCeremonies(queue.slice(1));
      setScreen(queue[0]);
    }
  }

  // after a full-screen ceremony: the next one if both happened at once, otherwise back to the quiz
  function nextCeremony() {
    const [next, ...rest] = ceremonies;
    setCeremonies(rest);
    setScreen(next ?? "quiz");
  }

  function runCommand(name, args = "") {
    setCommandMode(false);
    if (name === "/quit") return requestExit();
    if (name === "/settings") return setScreen("settings");
    if (name === "/stats") return setScreen("stats");
    if (name === "/badges") {
      return session
        .openBadges()
        .then((fresh) => {
          setFreshBadges(fresh);
          setScreen("badges");
        })
        .catch((err) => setProblem(err.message));
    }
    if (name === "/companion") return setScreen("companion");
    if (name === "/missed") return setScreen("missed");
    if (name === "/help") return setScreen("help");
    if (name === "/add") return library ? (setAddNew(false), setScreen("add")) : setNotice(t("quiz.previewNoAdd"));
    if (name === "/import") return library ? (setImportFrom(null), setScreen("import")) : setNotice(t("quiz.previewNoImport"));
    if (name === "/cards") return !library ? setNotice(t("quiz.previewNoDecks")) : !mix && (question?.tour || empty?.tour) ? setNotice(t("cards.tourNot")) : mix ? setScreen("cards-pick") : (setCardsDeck(deck), setScreen("cards"));
    if (name === "/trash") return library ? setScreen("trash") : setNotice(t("quiz.previewNoDecks"));
    if (name === "/decks") return library ? setScreen("decks") : setNotice(t("quiz.previewNoDecks"));
    if (name === "/hint" && phase === "asking") return setHintLevel((level) => level + 1);
    if (name === "/pause") {
      return session
        .pause(args)
        .then(({ snooze, list, message }) => {
          if (snooze === "off") setSnoozeUntil(0);
          if (typeof snooze === "number") {
            setSnoozeUntil(Date.now() + snooze);
            return phase !== "waiting" ? setNotice(t("quiz.pausedUntilNotice", { time: formatClock(Date.now() + snooze) })) : undefined; // while waiting, the status line says it
          }
          const paused = list && snoozeRef.current > Date.now() ? t("quiz.pausedUntilList", { time: formatClock(snoozeRef.current) }) : "";
          setNotice(paused + message);
        })
        .catch((err) => setProblem(err.message));
    }
    if (name === "/correct" && session.canOverrule()) return setConfirming(true); // asked first: a misclick would accept the answer for good
    setProblem(t("quiz.unknownCommand", { name }));
  }

  // /correct, confirmed: the last answer counts as right and is accepted from now on
  function overrule() {
    setConfirming(false);
    if (busy.current) return;
    busy.current = true;
    return session
        .overrule()
        .then((result) => {
          setOutcome(result);
          celebrate(result);
          if (phase === "empty") return ask(); // the card's next date changed: look again
          waitForNext(result.nextDue, result.cheers.length > 0);
        })
        .catch((err) => setProblem(t("quiz.saveFailed", { error: err.message })))
        .finally(() => {
          busy.current = false;
        });
  }

  function changeSettings(patch) {
    const previous = settingsRef.current;
    const next = { ...previous, ...patch };
    settingsRef.current = next;
    setSettings(next);
    alerts.configure({ sound: next.sound, volume: next.volume, speak: next.speak, voice: next.voice });
    persistSettings(patch).catch(() => {});
    if (patch.skipWeekends !== undefined) session.weekendsChanged().catch(() => {});
    if (patch.everyMs && phase === "waiting") setNextAt((at) => at - previous.everyMs + patch.everyMs);
    if (patch.rhythm) {
      sessionDone.current = 0;
      if (phase === "waiting" && !restUntil) waitForNext(); // the wait follows the new rhythm right away
    }
    if (patch.volume !== undefined || patch.sound === true) alerts.play("correct-0"); // audible preview
    if (patch.language) changeLanguage(patch.language);
    if (patch.homeLanguage !== undefined) setOwnLanguage(patch.homeLanguage);
  }

  // the welcome: each answer kept at once, and the step, so it goes on there after a restart
  function welcomeTo(step, patch) {
    if (patch) changeSettings(patch);
    setWelcomeStep(step);
    session.setWelcomeStep(step).catch(() => {});
  }

  useEffect(() => {
    if (screen === "welcome" && library) library.allDecks().then((decks) => setTourThere(decks.some((d) => d.tour)), () => {});
  }, [screen, library]);

  async function startWith(how) {
    if (busy.current) return; // a second Enter while the first words are being made
    busy.current = true;
    try {
      await begin(how);
    } finally {
      busy.current = false;
    }
  }

  async function begin(how) {
    // the import may still be cancelled, back to the welcome: it ends the welcome once it's done
    if (how === "import" && library) {
      setImportFrom("welcome");
      return setScreen("import");
    }
    // a first deck from AI help: set up first, Esc there goes back to the welcome
    if (how === "ai" && library && !settingsRef.current.ai) {
      setAiFrom("welcome");
      return setScreen("ai");
    }
    session.setWelcomeStep(null).catch(() => {});
    if (how === "tour" || !library) return setScreen("quiz");
    if (how === "own" || how === "ai") {
      // the deck named after the language you're learning, and an example card in your pair; from AI
      // help, a list of everyday words of the pair to ask for
      const { homeLanguage, language: ui, learningLanguage: learning } = settingsRef.current;
      const home = homeLanguage ?? ui;
      const name = languageName(learning) ?? "";
      const sample = learning && hasFirstWords(home, learning) ? sampleCard(home, learning) : null;
      const request = how === "ai" && name ? t("welcome.aiRequest", { count: FIRST_WORDS_COUNT, language: name, home: languageName(home) }) : null;
      setAddSuggest({ name: name && name.charAt(0).toLocaleUpperCase(ui) + name.slice(1), example: sample && `${sample.front} = ${sample.back[0]}`, request });
      setAddNew(true);
      return setScreen("add");
    }
    try {
      const { deck: started, removed } = await library.startFirstWords({ home: settingsRef.current.homeLanguage ?? settingsRef.current.language, learning: settingsRef.current.learningLanguage });
      if (removed.length) await session.forget(removed);
      await session.workAdded();
      switchDeck(started.name);
    } catch (err) {
      setScreen("quiz");
      setProblem(err.message);
    }
  }

  // Every text follows at the next render; the tour is translated too, and asked again in the new
  // language. One translation at a time, so flicking through languages ends on the last one.
  function changeLanguage(lang) {
    setLanguage(lang);
    if (!library) return;
    tourSync.current = tourSync.current
      .then(() => library.matchTourLanguage())
      .then((renamed) => {
        if (!renamed) return;
        if (deckRef.current === renamed.from) {
          deckRef.current = renamed.to;
          onSwitchDeck?.(renamed.to);
          setDeck(renamed.to);
        }
        if (phase === "asking" && question?.tour) ask();
      })
      .catch(() => {});
  }

  // An empty answer reveals the card, and you grade yourself (gradeSelf). An empty Enter right after the
  // card appeared is the second half of the Enter that asked it: ignored.
  async function submit(raw) {
    const text = raw.trim();
    if (busy.current) return;
    if (!text) {
      if (Date.now() - shownAt.current < SETTLE_MS) return;
      session.reveal(question);
      say(question);
      shownAt.current = Date.now();
      setNudge(false);
      return setPhase("grading");
    }
    const result = await settle(() => session.answer(question, text, { hinted: hintLevel > 0 }));
    if (result) say(question, result.closest);
  }

  // pronunciation (/settings), once the answer is out
  function say(q, answer) {
    const spoken = toSpeak(q, answer);
    if (spoken) alerts.speak(spoken.text, spoken.lang);
  }

  // the second Esc counts only on the screen that asked for it: a revealed or a graded card starts over
  useEffect(() => {
    escArmed.current = 0;
    setNotice((shown) => (shown === t("quiz.escAgain") ? "" : shown));
  }, [phase, question]);
  const gradeSelf = (knew) => settle(() => session.selfGrade(question, knew, { hinted: hintLevel > 0 }));

  // a graded answer: the verdict, the celebration, then the wait for the next card
  async function settle(grading) {
    if (busy.current) return;
    busy.current = true;
    let nextDue = null;
    let cheered = false;
    try {
      const result = await grading();
      nextDue = result.nextDue;
      cheered = result.cheers.length > 0;
      sessionDone.current += 1;
      const length = sessionLength(settingsRef.current.rhythm);
      if (length !== null && sessionDone.current === length) setNotice(t("quiz.sessionDone", { count: length }));
      setOutcome(result);
      celebrate(result);
      return result;
    } catch (err) {
      setProblem(t("quiz.saveFailed", { error: err.message }));
      return null;
    } finally {
      busy.current = false;
      waitForNext(nextDue, cheered);
    }
  }

  // the deck practised from now on, without leaving the screen you're on (a deck deleted or renamed in /decks)
  function followDeck(name) {
    if (name === deck) return;
    onSwitchDeck?.(name);
    setDeck(name);
    changeSettings({ deck: name });
    ask();
  }

  // /decks → Delete, confirmed: the deck and its progress into the trash; another deck if it was this one
  async function deleteDeck(name) {
    const done = await library.deleteDeck(name, session.progressOf);
    await session.forget(done.cardIds);
    keepSavedMix((names) => names.filter((each) => each !== name));
    if (Array.isArray(mix) && mix.includes(name)) {
      const left = mix.filter((each) => each !== name);
      practise({ deck: name === deck ? left[0] : deck, mix: left.length >= 2 ? left : null });
    } else if (name === deck) followDeck(done.next);
    else if (phase === "empty" || mix === "all" || question?.label === name) ask(); // its card may be the one on screen
    return done;
  }

  // the decks saved to practise together when this run practises others (--deck): kept in step too
  function keepSavedMix(change) {
    const saved = settingsRef.current.mix;
    if (!Array.isArray(saved) || saved === mix) return;
    const next = [...new Set(change(saved))];
    changeSettings({ mix: next.length >= 2 ? next : null });
  }

  // a deck back from the trash, with its progress; the tour gives way to it
  async function restoreDeck(entryId) {
    const back = await library.restoreFromTrash(entryId);
    await session.restoreProgress(back.progress);
    if (back.removed.length) await session.forget(back.removed);
    await session.workAdded();
    if (back.removed.length || (back.kind === "deck" && phase === "empty")) followDeck(back.deck);
    else if (phase === "empty") ask();
    return back;
  }

  // /cards → Delete: the cards and their progress into the trash
  async function deleteCards(cardIds) {
    const done = await library.deleteCards(cardsDeck ?? deck, cardIds, session.progressOf);
    await session.forget(cardIds);
    return done;
  }

  // /decks → Merge: the cards into the other deck, the emptied deck (with what was there already) to the
  // trash; the decks practised follow
  async function mergeDecks(from, into) {
    const done = await library.mergeDecks(from, into, session.progressOf);
    if (done.left.length) await session.forget(done.left);
    if (Array.isArray(mix) && mix.includes(from)) {
      const left = [...new Set(mix.map((name) => (name === from ? into : name)))];
      practise({ deck: deck === from ? into : deck, mix: left.length >= 2 ? left : null });
    } else if (deck === from) followDeck(into);
    else if (phase === "empty") ask();
    return done;
  }

  function cardsClosed(changed) {
    setScreen("quiz");
    if (changed && (phase === "asking" || phase === "empty")) ask(); // the card on screen may be one you changed
  }

  function deckRenamed(from, to) {
    keepSavedMix((names) => names.map((name) => (name === from ? to : name)));
    if (Array.isArray(mix) && mix.includes(from)) {
      const renamed = mix.map((name) => (name === from ? to : name));
      onMix?.(renamed);
      setMix(renamed);
      changeSettings({ mix: renamed });
    }
    if (from !== deck) return;
    onSwitchDeck?.(to);
    setDeck(to);
    changeSettings({ deck: to });
  }

  // /decks and a first deck from /add: quiz another deck from now on, and remember it
  function switchDeck(name) {
    setScreen("quiz");
    if (name === deck && !mix) return;
    practise({ deck: name, mix: null });
  }

  // what the quiz asks from now on: one deck, or several together (`mix`: "all" or names), remembered
  function practise({ deck: name = deck, mix: together }) {
    onMix?.(together);
    setMix(together);
    if (name !== deck) {
      onSwitchDeck?.(name);
      setDeck(name);
    }
    changeSettings({ deck: name, mix: together });
    ask();
  }
  const deckLabel = mix === "all" ? t("decks.allLabel") : mix ? t("decks.mixLabel", { count: mix.length }) : deck;

  // Reset (from /settings), after a backup. Everything brings back the tour and the hatching egg.
  async function reset(scope) {
    await library.backupBeforeReset();
    await session.reset(scope);
    setFreshBadges([]);
    if (scope === "progress") {
      setScreen("quiz");
      return setNotice(t("quiz.progressReset"));
    }
    const tour = await library.resetLibrary();
    onSwitchDeck?.(tour);
    setDeck(tour);
    onMix?.(null);
    setMix(null);
    changeSettings({ deck: null, mix: null });
    setScreen("hatch");
    ask();
  }

  // after /import: its first new deck (or the one cards went into) is the one you practise; the tour's
  // progress goes if a deck of your own took its place
  async function importDone({ deck: target, removed, added, updated }) {
    if (importFrom === "welcome") session.setWelcomeStep(null).catch(() => {});
    setImportFrom(null);
    try {
      if (removed.length) await session.forget(removed);
      if (added || updated) await session.workAdded();
    } catch {
      // progress of removed tour cards stays: harmless
    }
    if (target && target !== deck) return switchDeck(target);
    setScreen("quiz");
    // the open card may be one the file just changed: asked again as it is now
    if ((added || updated) && (phase === "asking" || phase === "empty")) ask();
  }

  // AI help set up (or not): from the welcome, on to the first deck, or back to the welcome
  function aiClosed(said) {
    if (aiFrom !== "welcome") return setScreen("settings"), said && setNotice(said);
    setAiFrom(null);
    if (settingsRef.current.ai) return begin("ai");
    setScreen("welcome");
  }

  function importCancelled() {
    if (importFrom === "welcome") {
      setImportFrom(null);
      return setScreen("welcome");
    }
    setScreen("quiz");
    setNotice(t("cli.restore.nothingChanged"));
  }

  // after /add: a first deck of your own replaces the tour; a deck started from /decks (or in place
  // of an empty one) becomes the one you practise; new cards end an empty state
  function addDone({ deck: started, removed, stale = [], added, dropped }) {
    setScreen("quiz");
    setAddSuggest(null);
    setAddInto(null);
    if (removed.length) session.forget(removed).catch(() => {});
    if (stale.length) session.forgetKeys(stale).catch(() => {});
    if (added) session.workAdded().catch(() => {});
    const switching = started && (removed.length || phase === "empty" || addNew);
    if (switching) switchDeck(started);
    else if (phase === "empty" && added) ask();
    const notes = [dropped && t("quiz.cardNotSaved"), started && !switching && t("quiz.deckReadyElsewhere", { deck: started, current: deck })];
    setNotice(notes.filter(Boolean).join(" ")); // after ask(), which clears the notice
  }

  const width = usePanelWidth();
  const roomForDragon = useRoomForDragon();
  // The "/" menu is long: in a short window it takes the room of the dragon (a question is open) or of
  // the card already answered (between cards), and shows as many commands as fit, scrolling with ↑/↓
  const { rows } = useWindow();
  const tight = rows > 0 && rows < ROWS_FOR_MENU;
  const menuOverCard = tight && commandMode && (phase === "waiting" || phase === "empty");
  const menuOverHeader = tight && screen === "quiz" && phase === "asking" && typingCommand;
  const lines = (text) => (text ? linesIn(text, width - 6) : 0);
  const cardLines = question && !menuOverCard ? lines(question.prompt) - 1 + lines(question.context && `(${question.context})`) + (hintLevel > 0 ? lines(`${t("quiz.hintLabel")}   ${makeHint(hintTarget(question.expected), hintLevel)}`) : 0) : 0;
  const menuRows = tight ? Math.max(3, rows - (menuOverCard ? 15 : 16) - cardLines) : null;
  const behindMenu = menuOverCard ? "none" : "flex"; // hidden, not taken away: badges don't unlock (and chime) twice
  const border = !outcome ? theme.accent : outcome.result === "wrong" ? theme.bad : theme.good;
  const pausedUntil = pauseEnd(now);
  const tick = Math.floor(now / TICK_MS);
  const frame = SPINNER[tick % SPINNER.length];
  const stats = session.stats();
  // mood: how the last answer went, otherwise whether today's goal is done (Header adds the blinking)
  const resting = stats.today.goalMet ? "smile" : "idle";
  const face = outcome?.result === "wrong" ? "sad" : outcome ? "happy" : resting;
  // strictly boolean: a bare 0 leaking into the markup crashes Ink ("Text string must be rendered inside <Text>")
  const paused = pausedUntil > nextAt || (now >= nextAt && pausedUntil > 0);
  // asleep: no key pressed for a while, whether a question is open or not; a key always wakes it,
  // even during a pause or quiet hours (where it nods off again sooner)
  const idleLimit = phase === "waiting" && pausedUntil > 0 ? PAUSED_SLEEP_AFTER_MS : SLEEP_AFTER_MS;
  const asleep = phase !== "loading" && now - lastActive > idleLimit;
  asleepRef.current = asleep;

  if (screen === "hatch")
    return html`<${Box} flexDirection="column" marginTop=${1} marginBottom=${1}><${Hatch} play=${alerts.play} onDone=${() => {
      session.markHatched().catch(() => {});
      setWelcomeStep("language");
      setScreen("welcome");
    }} /><//>`;
  if (screen === "welcome")
    return html`<${Box} flexDirection="column" marginTop=${1} marginBottom=${1}><${Welcome} step=${welcomeStep} settings=${settings} tour=${tourThere} onPreviewLanguage=${setLanguage} onStep=${welcomeTo} onStart=${startWith} /><//>`;
  if (screen === "summary") return html`<${Box} flexDirection="column" marginTop=${1} marginBottom=${1}><${Summary} stats=${stats} totals=${session.totals} bestCombo=${bestCombo.current} onDone=${exit} /><//>`;
  if (screen === "evolve" && evolution)
    return html`<${Box} flexDirection="column" marginTop=${1} marginBottom=${1}><${Evolution} ...${evolution} onClose=${() => {
      setEvolution(null);
      nextCeremony();
    }} /><//>`;
  if (screen === "die")
    return html`<${Box} flexDirection="column" marginTop=${1} marginBottom=${1}><${DieRoll} element=${stats.companion.element} stage=${stats.companion.index} play=${alerts.play} onClose=${nextCeremony} /><//>`;
  if (screen === "the-one") return html`<${Box} flexDirection="column" marginTop=${1}><${TheOne} play=${alerts.play} onClose=${nextCeremony} /><//>`;
  if (screen === "stats") return html`<${Box} flexDirection="column" marginTop=${1} marginBottom=${1}><${Stats} stats=${stats} getMonth=${session.month} onClose=${() => setScreen("quiz")} /><//>`;
  if (screen === "companion") return html`<${Box} flexDirection="column" marginTop=${1} marginBottom=${1}><${Companion} current=${stats.companion.index} best=${stats.streak.best} element=${stats.companion.element} roll=${stats.companion.roll} look=${settings.look} onLook=${(look) => changeSettings({ look })} onDefaultLook=${library ? () => setScreen("dragon-look") : null} onClose=${() => setScreen("quiz")} /><//>`;
  if (screen === "help") return html`<${Box} flexDirection="column" marginTop=${1} marginBottom=${1}><${Help} onClose=${() => setScreen("quiz")} /><//>`;
  if (screen === "missed") return html`<${Box} flexDirection="column" marginTop=${1} marginBottom=${1}><${Missed} getMissed=${session.missed} onClose=${() => setScreen("quiz")} /><//>`;
  if (screen === "badges") return html`<${Box} flexDirection="column" marginTop=${1} marginBottom=${1}><${Badges} badges=${stats.badges} fresh=${freshBadges} onClose=${() => setScreen("quiz")} /><//>`;

  return html`
    <${Box} flexDirection="column" marginTop=${1}>
      ${!SETTINGS_SCREENS.includes(screen) && !menuOverHeader && html`<${Header} compact=${settings.look === "compact" || !roomForDragon || (screen === "add" && rows > 0 && rows < ROWS_FOR_ADD)} deck=${deckLabel} everyMs=${settings.everyMs} rhythm=${settings.rhythm} wordCount=${question?.wordCount ?? empty?.count} stats=${stats} combo=${session.totals.combo} face=${face} event=${petEvent} tick=${tick} asleep=${asleep} />`}
      <${Box} marginTop=${SETTINGS_SCREENS.includes(screen) || menuOverHeader ? 0 : 1} flexDirection="column">
        ${screen === "settings" && html`<${Settings} settings=${settings} startRow=${settingsRow.current} onRow=${(row) => (settingsRow.current = row)} onChange=${changeSettings} onClose=${() => setScreen("quiz")} onAction=${library ? (row) => setScreen({ reset: "reset", homeLanguage: "home-language", ai: "ai", voice: "voice" }[row]) : null} />`}
        ${screen === "dragon-look" && html`<${DragonLook} element=${stats.companion.element} problem=${problem} onConfirm=${() => { setProblem(""); session.defaultLook().then(() => setScreen("companion")).catch((err) => setProblem(t("quiz.saveFailed", { error: err.message }))); }} onClose=${() => { setProblem(""); setScreen("companion"); }} />`}
        ${screen === "home-language" && html`<${LanguageSearch} title=${t("settings.homeTitle")} note=${t("welcome.homeNote")} current=${settings.homeLanguage ?? settings.language} currentNote=${settings.homeLanguage ? t("languages.current") : t("welcome.suggested")} onBack=${() => setScreen("settings")} onPick=${(code) => (changeSettings({ homeLanguage: code }), setScreen("settings"))} />`}
        ${screen === "ai" && html`<${AiSetup} current=${settings.ai} onSave=${(ai) => changeSettings({ ai })} onClose=${aiClosed} note=${aiFrom === "welcome" ? t("ai.noteWelcome") : undefined} />`}
        ${screen === "voice" && html`<${VoiceSetup} current=${settings.voice} speakOn=${settings.speak} play=${alerts.playFile} onSave=${(voice) => changeSettings(voice && !settingsRef.current.speak ? { voice, speak: true } : { voice })} onClose=${(said) => (setScreen("settings"), said && setNotice(said))} />`}
        ${screen === "reset" && html`<${Reset} stats=${stats} actions=${library} onConfirm=${reset} onClose=${() => setScreen("settings")} />`}
        ${screen === "import" && html`<${ImportScreen} actions=${library} fromWelcome=${importFrom === "welcome"} onDone=${importDone} onCancel=${importCancelled} />`}
        ${screen === "add" && html`<${AddCard} current=${deck} actions=${library} ai=${settings.ai} onDone=${addDone} startNew=${addNew} suggest=${addSuggest} into=${addInto} waiting=${waiting} />`}
        ${screen === "decks" && html`<${Decks} current=${deck} mix=${mix} onPractise=${practise} actions=${library} onDirections=${async (cardIds, directions) => {
          await session.setDirections(cardIds, directions);
          await session.workAdded();
          if (phase === "asking" && question && cardIds.includes(question.word.noteId)) ask(); // the open card follows the new way at once
        }} onLanguages=${(name) => name === deck && phase === "asking" && ask()} onPick=${switchDeck} onNew=${() => (setAddNew(true), setScreen("add"))} onDeleted=${deleteDeck} onRestored=${restoreDeck} onRenamed=${deckRenamed} onMerged=${mergeDecks} onClose=${() => setScreen("quiz")} />`}
        ${screen === "cards" && html`<${Cards} deck=${cardsDeck ?? deck} actions=${library} ai=${settings.ai} onDeleted=${deleteCards} onRestored=${restoreDeck} onEdited=${(keys) => session.forgetKeys(keys)} onAdd=${() => (setAddNew(false), setAddInto(cardsDeck ?? deck), setScreen("add"))} onClose=${cardsClosed} />`}
        ${screen === "cards-pick" && html`<${CardsDeckPick} actions=${library} mix=${mix} current=${deck} onPick=${(name) => (setCardsDeck(name), setScreen("cards"))} onClose=${() => setScreen("quiz")} />`}
        ${screen === "trash" && html`<${Trash} actions=${library} onRestore=${restoreDeck} onClose=${() => setScreen("quiz")} />`}
        ${!["settings", "ai", "voice", "reset", "home-language", "dragon-look", "import", "add", "decks", "trash", "cards", "cards-pick"].includes(screen) &&
          html`
              <${Fragment}>
              ${question && !menuOverCard &&
              html`
                <${Box} flexDirection="column" width=${width}>
                  <${CardTop} label=${question.label} width=${width} color=${border} />
                  <${Box} flexDirection="column" borderStyle="round" borderTop=${false} borderColor=${border} paddingX=${2} paddingTop=${1}>
                    <${Marked} bold text=${question.prompt} plain=${!question.tour} />
                    ${question.context && html`<${Text} dimColor>(${question.context})<//>`}
                    ${phase === "asking" && hintLevel > 0 && html`<${Text} dimColor>${t("quiz.hintLabel")}   ${makeHint(hintTarget(question.expected), hintLevel)}<//>`}
                    <${Box} marginTop=${1} flexDirection="column">
                      ${phase === "asking" && html`<${AnswerInput} key=${question.word.noteId + question.direction} onSubmit=${submit} onCommand=${runCommand} onExit=${escapeExit} onEdit=${clearProblem} onChange=${(value) => setTypingCommand(value.startsWith("/"))} menuRows=${menuRows} menuWidth=${width - 6} commands=${commandsFor({ phase: "asking" })} />`}
                      ${phase === "grading" && html`<${Revealed} question=${question} nudge=${nudge} />`}
                      ${phase !== "asking" && phase !== "grading" && outcome && html`<${Verdict} outcome=${outcome} question=${question} />`}
                    <//>
                  <//>
                <//>
              `}
              ${phase === "empty" && !menuOverCard && html`<${EmptyDeck} deck=${deckLabel} ...${empty} now=${now} width=${width} />`}
              <${Box} flexDirection="column" display=${behindMenu}>
                ${confetti && html`<${Confetti} width=${width} onDone=${() => setConfetti(false)} />`}
                ${!confetti && outcome?.cheers?.length > 0 && html`<${Cheers} cheers=${outcome.cheers} play=${alerts.play} />`}
                ${phase === "waiting" && tip && html`<${TipBox} tip=${tip} width=${width} />`}
              <//>
              <${Box} paddingX=${1} marginTop=${1} flexDirection="column">
                ${problem && html`<${Text} color=${theme.bad}>${problem}<//>`}
                ${phase === "loading" && html`<${Text}><${Text} color=${theme.accent}>${frame}<//><${Text} dimColor>${t("quiz.loading")}<//><//>`}
                ${notice && html`<${Text} color=${theme.accent}>${notice}<//>`}
                ${confirming && html`<${Text} color=${theme.warn}>${t("quiz.correctConfirm", { answer: session.wrongAnswer() })}<//>`}
                ${phase === "waiting" && paused && html`<${Text} dimColor>${t("quiz.pausedUntil", { time: formatClock(pausedUntil) })}${inQuietHours(now, settings.quiet) ? t("quiz.quietHours") : ""}<//>`}
                ${phase === "waiting" && !paused && restUntil && nextAt - now > settings.everyMs && html`<${Text} dimColor>${t("quiz.nothingWaiting", { when: whenDue(restUntil, now) })}<//>`}
                ${phase === "waiting" && !paused && sessionWait && sessionLength(settings.rhythm) && html`<${Text} dimColor>${t("quiz.sessionProgress", { done: sessionDone.current, count: sessionLength(settings.rhythm) })}<//>`}
                ${phase === "waiting" &&
                !paused &&
                !sessionWait &&
                !(restUntil && nextAt - now > settings.everyMs) &&
                html`<${Countdown} frame=${frame} left=${Math.max(0, nextAt - now)} of=${settings.everyMs} width=${width - 2} />`}
                ${(phase === "waiting" || phase === "empty") && commandMode && html`<${AnswerInput} commandOnly initial="/" menuRows=${menuRows} menuWidth=${width - 2} commands=${commandsFor({ phase: "waiting", canOverrule: session.canOverrule() })} onCommand=${runCommand} onCancel=${() => setCommandMode(false)} onEdit=${clearProblem} />`}
                ${phase !== "loading" && !commandMode && html`<${KeyHints} text=${confirming ? t("keyHints.confirm", { yes: t("choice.yesKey").split("|")[0], no: t("choice.noKey").split("|")[0] }) : phase === "grading" ? t("keyHints.grading") : phase === "asking" ? t("keyHints.asking") : phase === "empty" ? t("keyHints.empty") : session.canOverrule() ? t("keyHints.correctFirst", { rest: t(sessionWait ? "keyHints.sessionWaiting" : "keyHints.waiting") }) : t(sessionWait ? "keyHints.sessionWaiting" : "keyHints.waiting")} />`}
              <//>
              <//>
            `}
      <//>
    <//>
  `;
}
