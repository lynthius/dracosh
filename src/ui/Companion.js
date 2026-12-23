import { t } from "../i18n.js";
import { Fragment, useState } from "react";
import { Box, useInput } from "ink";
import { dragonName, elementName, STAGES } from "../progress.js";
import { html, KeyHints, readable, Text, theme, usePanelWidth, useWindow } from "./kit.js";
import { ELEMENT_COLOR, Mascot } from "./Mascot.js";

const FORM_WIDTH = 22;
const FORM_ROWS = 8; // a form with its name, what it needs and the line under it
const TEXT_ROWS = 17; // the rest of the screen, its lines wrapped once

const requirement = (stage, locked) => (stage.from === 0 ? t("companion.fromStart") : t(locked ? "companion.needsDays" : "companion.days", { count: stage.from }));

// Every form of the companion. Forms you haven't reached are flat silhouettes named "???".
// Its moods aren't listed here on purpose: you find them out by playing.
// `look` and `onLook`: whether the quiz shows the dragon, switched from here
// `onDefaultLook`: a dragon with an element can go back to the green one from here (it asks first)
export function Companion({ current, best, element = null, roll = null, look = "dragon", onLook = null, onDefaultLook = null, onClose }) {
  const panel = usePanelWidth();
  // a window too short for every form shows one row of them, turned with ←/→, from the dragon's own on
  const { rows } = useWindow();
  const across = Math.max(1, Math.floor((panel - 6) / FORM_WIDTH));
  const short = rows > 0 && rows < TEXT_ROWS + Math.ceil(STAGES.length / across) * FORM_ROWS;
  const pages = short ? Math.ceil(STAGES.length / across) : 1;
  const [turned, setTurned] = useState(null);
  const page = Math.min(turned ?? Math.floor(current / across), pages - 1);
  const forms = STAGES.map((stage, i) => ({ stage, i })).filter(({ i }) => !short || Math.floor(i / across) === page);
  const canDrop = Boolean(element && onDefaultLook);
  const pressed = (name, input, key) => !key.ctrl && !key.meta && t(name).split("|").includes(input.toLowerCase());
  useInput((input, key) => {
    if (onLook && pressed("companion.compactKey", input, key)) return onLook(look === "compact" ? "dragon" : "compact");
    if (canDrop && pressed("companion.lookKey", input, key)) return onDefaultLook();
    if (key.escape || key.return || input === "q") return onClose();
    if (key.leftArrow) return setTurned(Math.max(0, page - 1));
    if (key.rightArrow) return setTurned(Math.min(pages - 1, page + 1));
  });
  const firstKey = (name) => t(name).split("|")[0];
  const hints = [
    pages > 1 && t("keyHints.page"),
    onLook && t("keyHints.companionQuizLook", { key: firstKey("companion.compactKey") }),
    canDrop && t("keyHints.companionDefaultLook", { key: firstKey("companion.lookKey") }),
    t("keyHints.back")
  ].filter(Boolean);

  return html`
    <${Fragment}>
      <${Box} flexDirection="column" borderStyle="round" borderColor=${theme.accent} paddingX=${2} width=${panel}>
        <${Text} bold color=${theme.accent}>${t("companion.title")}<//>
        <${Box} marginTop=${short && rows < 24 ? 0 : 1}>
          <${Text}>${t("companion.yourDragon")}<//>
          <${Text} bold color=${element ? readable(ELEMENT_COLOR[element]) : undefined}>${dragonName(current, element)}<//>
        <//>
        <${Text} dimColor>${element ? `${t("companion.element", { element: elementName(element) })}${roll ? t("companion.rolled", { face: roll.face, day: roll.on }) : ""}` : t("companion.noElement")}<//>
        <${Box} marginTop=${short ? 0 : 1}><${Text} dimColor>${t("companion.evolves", { count: best })}<//><//>
        ${onLook && html`<${Box} marginTop=${short ? 0 : 1}><${Text} dimColor>${t("companion.quizLook", { look: t(`companion.looks.${look}`) })}<//><//>`}

        <${Box} marginTop=${1} flexWrap="wrap">
          ${forms.map(({ stage, i }) => {
            const locked = i > current;
            return html`
              <${Box} key=${stage.id} width=${FORM_WIDTH} flexDirection="column" marginBottom=${short ? 0 : 1}>
                <${Box} flexDirection="column"><${Mascot} stage=${i} locked=${locked} face=${locked ? "idle" : "smile"} element=${element} /><//>
                <${Text} bold=${i === current} color=${i === current ? theme.accent : undefined} dimColor=${locked}>${locked ? t("companion.unknown") : stage.name}${i === current ? t("companion.now") : ""}<//>
                <${Text} dimColor>${requirement(stage, locked)}<//>
              <//>
            `;
          })}
        <//>
      <//>
      <${Box} paddingX=${1}><${KeyHints} text=${hints.join(" · ")} /><//>
    <//>
  `;
}
