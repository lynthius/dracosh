import { t } from "../i18n.js";
import { Fragment, useState } from "react";
import { Box, useInput } from "ink";
import { dragonName } from "../progress.js";
import { formatRange } from "../vacation.js";
import { html, keepPhrases, KeyHints, Text, theme, usePanelWidth, useWindow } from "./kit.js";

// One shape for every day; only the color tells them apart, GitHub-contribution style.
function tileColor(cell, goal) {
  if (cell.goalMet) return theme.good;
  if (cell.correct > 0) return cell.correct >= goal / 2 ? theme.dayHalfway : theme.daySome;
  if (cell.today) return theme.accent; // today with nothing done yet
  if (cell.future) return theme.dayFuture;
  return cell.rest ? theme.dayRest : theme.dayNone;
}

// A plain full-month grid: weeks as rows under one-letter day headers.
// Today: its weekday letter lights up, and its tile is violet until the first correct answer.
function Calendar({ month, goal }) {
  const todayColumn = month.weeks.flat().findIndex((cell) => cell?.today) % 7;
  return html`
    <${Box} flexDirection="column">
      <${Box}>
        ${t("stats.weekdays").split(" ").map((letter, i) =>
          i === todayColumn ? html`<${Text} key=${i} color=${theme.accent} bold>${letter} <//>` : html`<${Text} key=${i} dimColor>${letter} <//>`
        )}
      <//>
      ${month.weeks.map(
        (week, w) => html`
          <${Box} key=${w}>
            ${week.map((cell, d) => (cell ? html`<${Text} key=${d}><${Text} color=${tileColor(cell, goal)}>■<//> <//>` : html`<${Text} key=${d}>  <//>`))}
          <//>
        `
      )}
    <//>
  `;
}

function Legend({ goal }) {
  const items = [
    [theme.good, t("stats.legend.goal", { goal })],
    [theme.dayHalfway, t("stats.legend.halfway")],
    [theme.daySome, t("stats.legend.some")],
    [theme.dayNone, t("stats.legend.none")],
    [theme.dayRest, t("stats.legend.rest")],
    [theme.accent, t("stats.legend.today")]
  ];
  // a box per item, so a longer language wraps whole items instead of splitting one
  return html`
    <${Box} flexWrap="wrap" columnGap=${2}>
      ${items.map(([color, label]) => html`<${Text} key=${label}><${Text} color=${color}>■<//><${Text} dimColor> ${label}<//><//>`)}
    <//>
  `;
}

// "cards      12 mastered · …": the label and its padding come with the text; in a narrow window the
// value wraps under itself, not under the label
function Labeled({ text }) {
  const [, label = "", value = text] = text.match(/^(\S.*?\s{2,})(\S.*)$/s) ?? [];
  return html`
    <${Box}>
      <${Box} flexShrink=${0}><${Text} dimColor>${label}<//><//>
      <${Text} dimColor>${keepPhrases(value)}<//>
    <//>
  `;
}

const ROWS_FOR_STATS = 35; // in a shorter window the month's numbers go beside its calendar
const COLUMNS_FOR_BESIDE = 56;

export function Stats({ stats, getMonth, onClose }) {
  const panel = usePanelWidth();
  const { rows } = useWindow();
  const beside = rows > 0 && rows < ROWS_FOR_STATS && panel >= COLUMNS_FOR_BESIDE;
  const gap = beside && (rows < 24 || panel < 66) ? 0 : 1; // no blank lines where even that is too tall
  const [offset, setOffset] = useState(0);
  useInput((input, key) => {
    if (key.escape || key.return || input === "q") return onClose();
    if (key.leftArrow) return setOffset((o) => o - 1);
    if (key.rightArrow) return setOffset((o) => Math.min(0, o + 1));
  });

  const { streak, today, goal, companion } = stats;
  const accuracy = today.asked ? Math.round((today.correct / today.asked) * 100) : null;
  const unlocked = stats.badges.filter((b) => b.unlockedOn).length;
  const month = getMonth(offset);
  const next = companion.nextAt ? t("stats.nextForm", { count: companion.nextAt }) : t("stats.fullyEvolved");
  const title = dragonName(companion.index, companion.element);

  return html`
    <${Fragment}>
      <${Box} flexDirection="column" borderStyle="round" borderColor=${theme.accent} paddingX=${2} width=${panel}>
        <${Text} bold color=${theme.accent}>${t("stats.title")}<//>

        <${Box} marginTop=${gap} flexDirection="column">
          <${Text}>
            ${streak.days > 0 ? html`<${Text} color=${theme.warn} bold>${t("stats.streak", { count: streak.days })}<//>` : html`<${Text} dimColor>${t("stats.noStreak")}<//>`}
            <${Text} dimColor>${keepPhrases(t("stats.bestAndFreezes", { best: streak.best, count: streak.freezes }))}<//>
          <//>
          <${Labeled} text=${t("stats.today", { correct: today.correct, goal, accuracy: accuracy === null ? "" : t("stats.accuracy", { percent: accuracy }) })} />
          <${Labeled} text=${t("stats.cards", { mastered: stats.mastered, practised: stats.practiced, total: stats.totalCorrect })} />
          <${Labeled} text=${t("stats.companion", { name: title, stage: companion.index + 1, next })} />
          <${Labeled} text=${t("stats.restDays", { weekends: t(stats.skipWeekends ? "stats.weekends" : "stats.noWeekends"), daysOff: stats.vacation.upcoming.length ? t("stats.daysOff", { ranges: stats.vacation.upcoming.map((v) => formatRange(v.from, v.to)).join(", ") }) : "" })} />
        <//>

        <${Box} marginTop=${gap} flexDirection=${beside ? "row" : "column"}>
          ${!beside && html`<${Text} bold>${month.label}<//>`}
          <${Box} marginTop=${beside ? 0 : 1} flexShrink=${0}><${Calendar} month=${month} goal=${goal} /><//>
          <${Box} marginTop=${beside ? 0 : 1} marginLeft=${beside ? 3 : 0} flexDirection="column">
            ${beside && html`<${Text} bold>${month.label}<//>`}
            <${Text} dimColor>${t("stats.month", { goalDays: month.goalDays, days: month.daysSoFar, correct: month.correct })}<//>
            <${Legend} goal=${goal} />
          <//>
        <//>

        <${Box} marginTop=${gap}><${Text} dimColor>${keepPhrases(t("stats.badgesLine", { unlocked, total: stats.badges.length }))}<//><//>
      <//>
      <${Box} paddingX=${1}><${KeyHints} text=${t("keyHints.stats")} /><//>
    <//>
  `;
}
