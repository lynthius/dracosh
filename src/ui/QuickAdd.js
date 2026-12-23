import { useEffect, useRef, useState } from "react";
import { Box, useApp, useInput } from "ink";
import { providerName } from "../ai.js";
import { formatLine, parseLine } from "../cardline.js";
import { t } from "../i18n.js";
import { isKnown, languageName } from "../language.js";
import { ownDecks, setLearning } from "../manage.js";
import { describeOutcome, draftFrom, keepDraft, prepare, startingDeck, typedCard } from "../quickadd.js";
import { AnswerInput } from "./AnswerInput.js";
import { Choice } from "./Choice.js";
import { cutToWidth, html, KeyHints, Text, theme, usePanelWidth } from "./kit.js";

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SHOWN_ADDED = 5; // cards added in a row, newest last
const engine = { prepare, draftFrom, keepDraft, ownDecks, setLearning, startingDeck };

const capital = (text) => (text ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : text);

// `dracosh add` in a terminal: one screen with the deck and its direction on top and the card from AI
// under it, asked for as soon as it opens. With `text` it adds that one and ends; without, it adds
// one word after another until Esc. `deck`: --deck, the deck it starts on (←/→ picks another, for
// this add only: the quiz keeps its own). `onExit({ added, error })`: the cards added (their outcomes),
// or what stopped it. The screen clears then: what was added is printed after it.
export function QuickAdd({ text: given = "", deck: startDeck, settings, onExit, use = engine }) {
  const { exit } = useApp();
  const panel = usePanelWidth();
  const loop = !given;
  const [text, setText] = useState(given);
  const [decks, setDecks] = useState(null); // your decks' names, for ←/→
  const [index, setIndex] = useState(0);
  const [flip, setFlip] = useState(false);
  const [ready, setReady] = useState(null); // from prepare: the deck, the plan
  const [draft, setDraft] = useState(null); // from draftFrom
  const [step, setStep] = useState(given ? "card" : "type"); // type | card | learning | edit | back
  const [problem, setProblem] = useState("");
  const [added, setAdded] = useState([]); // outcomes of cards added in a row
  const [closing, setClosing] = useState(false);
  const [learningPick, setLearningPick] = useState(0);
  const [spin, setSpin] = useState(0);
  const [round, setRound] = useState(0); // a new one asks again (the learning language was just said)
  const asking = useRef(null);
  const busy = useRef(false);
  const deck = decks?.[index];

  const finish = (result) => {
    asking.current?.abort();
    onExit(result);
    setClosing(true);
  };
  useEffect(() => {
    if (closing) exit();
  }, [closing]);

  useEffect(() => {
    use.ownDecks().then((own) => {
      const names = own.map((d) => d.name);
      if (!names.length) return finish({ error: new Error(t("quickAdd.noDeck")) });
      use.startingDeck({ deck: startDeck, settings }).then(
        (name) => {
          setIndex(Math.max(0, names.indexOf(name)));
          setDecks(names);
        },
        (err) => finish({ error: err })
      );
    }, (err) => finish({ error: err }));
    return () => asking.current?.abort();
  }, []);

  // the card for the text, in the deck shown, the way round shown: asked again when one of them changes
  // (not when you come back from editing it)
  useEffect(() => {
    if (!decks || step !== "card" || !text) return;
    asking.current?.abort();
    const controller = new AbortController();
    asking.current = controller;
    setDraft(null);
    setProblem("");
    (async () => {
      const found = await use.prepare(text, { deck, settings });
      if (controller.signal.aborted) return;
      if (found.status === "refused") {
        setProblem(describeOutcome(found));
        return loop ? (setStep("type"), setText("")) : undefined;
      }
      setReady(found);
      const plan = found.plan;
      if (plan?.mode === "language" && !plan.sure && isKnown(plan.languages.front) && isKnown(plan.languages.back)) {
        setLearningPick(Math.max(0, [plan.languages.front, plan.languages.back].indexOf(plan.learning)));
        return setStep("learning");
      }
      const made = await use.draftFrom(found, { settings, flip, signal: controller.signal });
      if (controller.signal.aborted) return;
      setDraft(made);
      if (made.status === "noCard" && !settings.ai) setStep("back"); // no AI help: straight to typing the answer
    })().catch((err) => {
      if (!controller.signal.aborted) setProblem(err.message);
    });
    return () => controller.abort();
  }, [decks, index, flip, text, round]);

  const writing = step === "card" && text && !draft && !problem;
  useEffect(() => {
    if (!writing) return;
    const timer = setInterval(() => setSpin((n) => n + 1), 100);
    return () => clearInterval(timer);
  }, [writing]);

  async function keep(fields) {
    if (busy.current) return;
    busy.current = true;
    try {
      const outcome = await use.keepDraft({ ...draft, status: "draft" }, { fields });
      if (outcome.status === "duplicate") {
        setDraft({ ...draft, status: "duplicate", card: outcome.card });
        return setStep("card"); // said there, from an edit too
      }
      if (!loop) return finish({ added: [outcome] });
      setAdded((list) => [...list, outcome]);
      next();
    } catch (err) {
      setProblem(err.message);
    } finally {
      busy.current = false;
    }
  }

  // the field for the next word (adding several), or the end (one word)
  function next() {
    if (!loop) return finish({ added });
    asking.current?.abort();
    setText("");
    setDraft(null);
    setReady(null);
    setFlip(false);
    setProblem("");
    setStep("type");
  }

  const language = ready?.plan?.mode === "language";
  useInput(
    (input, key) => {
      if (busy.current) return; // a card being saved: nothing changes under it
      if (key.escape) return next();
      if (key.leftArrow || key.rightArrow) {
        if (!decks || decks.length < 2) return;
        setFlip(false);
        return setIndex((i) => (i + (key.rightArrow ? 1 : decks.length - 1)) % decks.length);
      }
      if (input === "s" && language) return setFlip((f) => !f);
      if (!draft) return;
      if (key.return && draft.status === "draft") return keep(draft.fields);
      if (key.return && draft.status === "noCard") return setStep("back");
      if (key.return && draft.status === "duplicate" && loop) return next();
      if (input === "e" && draft.status === "draft") return setStep("edit");
    },
    { isActive: step === "card" }
  );

  if (!decks || closing) return null;

  // the deck and the way round: "Hiszpański ←/→ · hiszpański → polski"
  const plan = ready?.plan;
  const [from, to] = plan?.mode === "language" ? (flip ? [plan.home, plan.learning] : [plan.learning, plan.home]) : [];
  const way = from ? `${capital(languageName(from))} → ${languageName(to)}` : "";
  const top = html`
    <${Box}>
      <${Text} bold color=${theme.accent}>${cutToWidth(deck ?? "", 30)}<//>
      ${decks.length > 1 && step === "card" && html`<${Text} color=${theme.hint}> ←/→<//>`}
      ${way && html`<${Text} color=${theme.hint}> · ${way}<//>`}
    <//>
  `;
  const list = added.length > 0 && html`
    <${Box} flexDirection="column" marginTop=${1}>
      ${added.slice(-SHOWN_ADDED).map((outcome, i) => html`<${Text} key=${i} color=${theme.good} wrap="truncate-end">✓ ${formatLine({ front: outcome.card.front, back: outcome.card.back, cloze: outcome.card.cloze })}<//>`)}
    <//>
  `;
  const shell = (body, hints) => html`
    <${Box} flexDirection="column" width=${panel}>
      ${top}
      ${list}
      <${Box} flexDirection="column" marginTop=${1}>${body}<//>
      ${problem && html`<${Box} marginTop=${1}><${Text} color=${theme.warn}>${problem}<//><//>`}
      <${Box} marginTop=${1}><${KeyHints} text=${hints} /><//>
    <//>
  `;
  const deckKeys = decks.length > 1 ? [t("quickAdd.keys.deck")] : [];
  const leave = loop && step !== "type" ? t("quickAdd.keys.back") : loop ? t("quickAdd.keys.done") : t("quickAdd.keys.cancel");

  if (step === "type") {
    return shell(
      html`<${Box} flexDirection="column"><${Text} color=${theme.hint}>${t("quickAdd.typeWord")}<//><${AnswerInput} plain onSubmit=${(value) => value.trim() && (setText(value), setProblem(""), setStep("card"))} onExit=${() => finish({ added })} /><//>`,
      t("quickAdd.keys.add") + " · " + leave
    );
  }

  if (step === "learning") {
    const sides = [plan.languages.front, plan.languages.back];
    const pick = async (i) => {
      try {
        await use.setLearning(ready.deck, sides[i]);
        setStep("card");
        setRound((n) => n + 1); // prepared again, now sure
      } catch (err) {
        setProblem(err.message);
      }
    };
    return shell(
      html`<${Box} flexDirection="column"><${Text}>${t("quickAdd.learningAsk", { deck: ready.deck })}<//><${Box} marginTop=${1}><${Choice} options=${sides.map((code) => ({ label: capital(languageName(code)) }))} selected=${learningPick} onMove=${setLearningPick} onPick=${pick} onCancel=${next} /><//><//>`,
      t("keyHints.choiceCancel", { choose: t("choice.keys") })
    );
  }

  if (step === "edit") {
    const save = (value) => {
      const fields = parseLine(value);
      if (!fields.front || (!fields.cloze && !fields.back.length)) return setProblem(t("add.needBack"));
      keep(fields);
    };
    return shell(html`<${AnswerInput} plain cardLine initial=${formatLine(draft.fields)} onSubmit=${save} onExit=${() => (setProblem(""), setStep("card"))} />`, t("keyHints.tabPart") + " · " + t("quickAdd.keys.add") + " · " + t("quickAdd.keys.back"));
  }

  if (step === "back") {
    const save = (value) => {
      const fields = typedCard(ready, value, { flip });
      if (!fields) return setProblem(t("add.needBack"));
      keep(fields);
    };
    return shell(html`<${Box} flexDirection="column"><${Text}>${t("quickAdd.typeBack", { text: ready.text })}<//><${AnswerInput} plain onSubmit=${save} onExit=${() => (setProblem(""), setStep("card"))} /><//>`, t("quickAdd.keys.add") + " · " + t("quickAdd.keys.back"));
  }

  // the card step: writing, the card, already there, or no card from AI
  const flipKey = language ? [t("quickAdd.keys.flip")] : [];
  let body;
  let keys;
  if (!draft) {
    body = writing && settings.ai ? html`<${Text} color=${theme.accent}>${SPIN[spin % SPIN.length]} ${t("add.ai.writingStart", { provider: providerName(settings.ai.provider) })}<//>` : html`<${Text}> <//>`;
    keys = [...flipKey, ...deckKeys, leave];
  } else if (draft.status === "draft") {
    const { front, back, example } = draft.fields;
    body = html`
      <${Box} paddingLeft=${2} flexDirection="column">
        <${Text} bold>${draft.suggested ? html`<${Text} color=${theme.accent}>✦ <//>` : ""}${formatLine({ front, back, cloze: draft.fields.cloze })}<//>
        ${example && html`<${Text} color=${theme.hint}>${example}<//>`}
      <//>
    `;
    keys = [t("quickAdd.keys.add"), t("quickAdd.keys.edit"), ...flipKey, ...deckKeys, leave];
  } else if (draft.status === "duplicate") {
    body = html`<${Text} color=${theme.warn}>${t("quickAdd.duplicate", { deck: draft.deck, card: formatLine({ front: draft.card.front, back: draft.card.back, cloze: draft.card.cloze }) })}<//>`;
    keys = [...(loop ? [t("quickAdd.keys.next")] : []), ...flipKey, ...deckKeys, leave];
  } else {
    body = html`
      <${Box} flexDirection="column">
        <${Text}>${draft.text}<//>
        ${draft.error && html`<${Text} color=${theme.warn}>${draft.error.message}<//>`}
        ${draft.tried && !draft.error && html`<${Text} color=${theme.warn}>${draft.notLanguage ? t("quickAdd.notLanguage", { language: languageName(draft.notLanguage) }) : t("quickAdd.noSuggestion")}<//>`}
      <//>
    `;
    keys = [t("quickAdd.keys.type"), ...flipKey, ...deckKeys, leave];
  }
  return shell(body, keys.join(" · "));
}
