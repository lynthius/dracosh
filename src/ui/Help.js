import { Fragment, useState } from "react";
import { Box, useInput } from "ink";
import { t } from "../i18n.js";
import { MAX_FREEZES } from "../progress.js";
import { cellWidth, html, KeyHints, linesIn, Text, theme, usePanelWidth, useWindow } from "./kit.js";

// built at render time, so the texts follow the app language
const keys = () => [
  [t("help.keys.enter"), t("help.keys.enterWhat")],
  [t("help.keys.grade"), t("help.keys.gradeWhat")],
  ["/", t("help.keys.slashWhat")],
  [t("help.keys.esc"), t("help.keys.escWhat")],
  ["q", t("help.keys.qWhat")],
  [t("help.keys.anyKey"), t("help.keys.anyKeyWhat")]
];

const how = () => [
  t("help.how.spacing"),
  t("help.how.typos"),
  t("help.how.cards"),
  t("help.how.streak"),
  t("help.how.freezes", { max: MAX_FREEZES })
];

const outside = () => [
  [`dracosh --deck "${t("help.outside.deckExample")}"`, t("help.outside.deck")],
  ["dracosh --data", t("help.outside.data")],
  ["dracosh restore", t("help.outside.restore")],
  ["dracosh --help", t("help.outside.help")]
];

// the left column fits its longest entry, whatever the language; in a narrow pane each text goes
// under its key instead of into a thin column
const NARROW_TEXT = 24;
// → [{ height, node }]
function keyRows(rows, panel) {
  const width = Math.max(...rows.map(([left]) => cellWidth(left))) + 2;
  const room = panel - 6; // the border and its padding
  if (room - width < NARROW_TEXT)
    return rows.map(([left, right]) => ({
      height: linesIn(left, room) + linesIn(right, room - 2),
      node: html`
        <${Box} key=${left} flexDirection="column">
          <${Text} color=${theme.accent}>${left}<//>
          <${Box} marginLeft=${2}><${Text}>${right}<//><//>
        <//>
      `
    }));
  return rows.map(([left, right]) => ({
    height: linesIn(right, room - width),
    node: html`
      <${Box} key=${left}>
        <${Box} width=${width} flexShrink=${0}><${Text} color=${theme.accent}>${left}<//><//>
        <${Text}>${right}<//>
      <//>
    `
  }));
}

const dotRows = (lines, panel) =>
  lines.map((line) => ({ height: linesIn(line, panel - 8), node: html`<${Box} key=${line}><${Box} width=${2} flexShrink=${0}><${Text} dimColor>·<//><//><${Text}>${line}<//><//>` }));

const Section = ({ title, children }) => html`
  <${Box} flexDirection="column" marginTop=${1}>
    <${Text} bold>${title}<//>
    ${children}
  <//>
`;

// The sections split into pages of `room` lines at most: a section that doesn't fit whole starts the
// next page, and one longer than a page goes on there under its title. → [[{ title, rows }]]
export function pagesOf(sections, room) {
  const TITLE = 2; // with the blank line above it
  const pages = [[]];
  let left = room;
  for (const { title, rows } of sections) {
    const whole = TITLE + rows.reduce((sum, row) => sum + row.height, 0);
    if (whole > left && pages.at(-1).length) [left] = [room, pages.push([])];
    let part = null;
    for (const row of rows) {
      if (part && row.height > left) [left, part] = [room, (pages.push([]), null)];
      if (!part) {
        pages.at(-1).push((part = { title, rows: [] }));
        left -= TITLE;
      }
      part.rows.push(row);
      left -= row.height;
    }
  }
  return pages;
}

const FRAME = 8; // around the sections: the margins, the border, the title, the key hints, and two lines to spare

// How Dracosh works: the keys, the rules behind the spacing and the streak, and what you can do from
// the shell. On one screen where it fits; in a shorter window in pages, turned with ←/→.
export function Help({ onClose }) {
  const panel = usePanelWidth();
  const { rows } = useWindow();
  const [turned, setTurned] = useState(0);
  const sections = [
    { title: t("help.keysTitle"), rows: keyRows(keys(), panel) },
    { title: t("help.howTitle"), rows: dotRows(how(), panel) },
    { title: t("help.outsideTitle"), rows: keyRows(outside(), panel) }
  ];
  const pages = pagesOf(sections, rows ? Math.max(6, rows - FRAME) : Infinity);
  const page = Math.min(turned, pages.length - 1); // the window may have grown
  useInput((input, key) => {
    if (key.escape || key.return || input === "q") return onClose();
    if (key.leftArrow) return setTurned(Math.max(0, page - 1));
    if (key.rightArrow) return setTurned(Math.min(pages.length - 1, page + 1));
  });

  return html`
    <${Fragment}>
      <${Box} flexDirection="column" borderStyle="round" borderColor=${theme.accent} paddingX=${2} width=${panel}>
        <${Box} justifyContent="space-between"><${Text} bold color=${theme.accent}>${t("help.title")}<//>${pages.length > 1 && html`<${Text} dimColor>${page + 1}/${pages.length}<//>`}<//>
        ${pages[page].map((section) => html`<${Section} key=${section.title} title=${section.title}>${section.rows.map((row) => row.node)}<//>`)}
      <//>
      <${Box} paddingX=${1}><${KeyHints} text=${pages.length > 1 ? `${t("keyHints.page")} · ${t("keyHints.back")}` : t("keyHints.back")} /><//>
    <//>
  `;
}
