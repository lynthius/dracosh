import React, { createContext, useContext, useEffect, useState } from "react";
import { Text as InkText, Transform, useStdout } from "ink";
import htm from "htm";
import { t } from "../i18n.js";

export const html = htm.bind(React.createElement);

// Ink wraps with wrap-ansi and keeps the spaces, so when a word ends exactly at the edge, the space
// after it starts the next line (" elle viendra…"). In a text without line breaks of its own, any
// line after the first comes from wrapping, and a space at its start is that leftover: it goes.
// A space painted inverse or on a background (the answer line's cursor) is something to see: it stays.
const unspill = (line, index) => {
  if (index === 0) return line;
  const [, codes, space] = /^((?:\x1b\[[\d;]*m)*)(\s*)/.exec(line);
  return !space || /\x1b\[(?:7|4\d|10\d)[;m]/.test(codes) ? line : codes + line.slice(codes.length + space.length);
};
const InsideText = createContext(false);
const hasLineBreak = (node) =>
  typeof node === "string" ? node.includes("\n") : Array.isArray(node) ? node.some(hasLineBreak) : Boolean(node?.props) && hasLineBreak(node.props.children);

// Ink's Text, minus that space. Only the outermost Text wraps, so only it gets the fix; a Text that
// truncates instead of wrapping, or has line breaks of its own (indentation may follow them), is
// left as it is. Every UI file takes Text from here.
export function Text(given) {
  // high contrast has no dim text: a dim word takes the hint color, which still reads at 7:1
  const props = given.dimColor && highContrast() ? { ...given, dimColor: false, color: given.color ?? theme.hint } : given;
  const nested = useContext(InsideText);
  const text = React.createElement(InkText, props);
  if (nested) return text;
  const asIs = (props.wrap && props.wrap !== "wrap") || hasLineBreak(props.children);
  return React.createElement(InsideText.Provider, { value: true }, asIs ? text : React.createElement(Transform, { transform: unspill }, text));
}

// Dracosh palettes: soft violet accents and gold for fire and glory. Dark is the original look; light
// keeps the same hues, darkened until text reads at 4.5:1 or more on white, in 24-bit color and after
// the step down to 256 colors (Terminal.app). The dragon and the badge art keep their colors in both.
export const PALETTES = {
  dark: {
    accent: "#9d7cd8",
    good: "#4ade80",
    bad: "#f87171",
    warn: "#fbbf24",
    text: "#c9ccd3",
    hint: "#8b919c", // the words in key hints: quieter than text, easier to read than dim
    track: "#3a3f47",
    separator: "#5a606b", // the dots between key hints
    mark: "#2a2440", // behind `something to type`
    countdown: "#6b5e8a", // the bar until the next card
    locked: "#4a5058", // a badge not won yet
    flash: "#ffffff", // a badge lighting up
    sky: "#7dd3fc",
    pink: "#f0abfc",
    dayHalfway: "#3f9d5e",
    daySome: "#2f6b45",
    dayNone: "#3a3f47",
    dayRest: "#2a2e35",
    dayFuture: "#1c1f25",
    dieFace: "#f4f4f5",
    dieEdge: "#c7c9d1",
    diePips: "#2a2440"
  },
  light: {
    accent: "#7b4cca",
    good: "#117f3a",
    bad: "#b01212",
    warn: "#9c4a00",
    text: "#303030",
    hint: "#626262",
    track: "#dadada",
    separator: "#a8a8a8",
    mark: "#ece4fa",
    countdown: "#a08ad6",
    locked: "#c6c6c6",
    flash: "#000000",
    sky: "#027fbf",
    pink: "#b0179e",
    dayHalfway: "#5fbf7f",
    daySome: "#a6dcaa",
    dayNone: "#dadada",
    dayRest: "#e8e8e8",
    dayFuture: "#f4f4f4",
    dieFace: "#e4e4e4",
    dieEdge: "#a8a8b0",
    diePips: "#2a2440"
  }
};

// The colors in use. Screens read them while they render, so switching the theme repaints everything.
// /settings → Colors, laid over the palette. Colorblind-friendly: blue and orange (from the Okabe-Ito
// palette) instead of green and red, and calendar tiles that differ in lightness, not only in hue.
// High contrast: words at 7:1 or more (4.5:1 after the step down to 256 colors), and no dim text.
export const COLOR_MODES = {
  colorblind: {
    dark: { good: "#9ad8ff", bad: "#f0883e", dayHalfway: "#3f8fd0", daySome: "#007faf" },
    light: { good: "#004c7f", bad: "#a84c00", warn: "#4c4c00", dayHalfway: "#4c7fd7", daySome: "#7fafff" }
  },
  contrast: {
    dark: { accent: "#c4a8ff", good: "#7cf0a4", bad: "#ff9b9b", warn: "#ffd266", text: "#ffffff", hint: "#d0d0d0", track: "#808080", separator: "#a8a8a8", countdown: "#a58fe0", locked: "#8a8a8a" },
    light: { accent: "#5000a0", good: "#004c00", bad: "#870000", warn: "#7f4c00", text: "#000000", hint: "#303030", track: "#8a8a8a", separator: "#4c4c4c", countdown: "#6a4fb5", locked: "#8a8a8a" }
  }
};

export const theme = { ...PALETTES.dark };

// what the terminal said its background is ("light" or "dark"), for the auto theme; unknown: dark
let background = null;
export function setBackground(value) {
  background = value === "light" || value === "dark" ? value : null;
}
export const themeName = (choice) => (choice === "light" || choice === "dark" ? choice : background ?? "dark");
let applied = "dark";
let colors = "standard";
export function applyTheme(choice, colorMode = "standard") {
  applied = themeName(choice);
  colors = COLOR_MODES[colorMode] ? colorMode : "standard";
  Object.assign(theme, PALETTES[applied], COLOR_MODES[colors]?.[applied]);
  return applied;
}
export const highContrast = () => colors === "contrast";

// A sprite's own color (a badge's rank, the dragon's element) used for words: as it is on dark; on
// light, darkened in steps until it reads at 4.5:1 on white, in 24-bit color and in 256 (chalk's pick).
// High contrast asks 7:1 of it on either background.
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (rgb) => rgb.map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const onWhite = (rgb) => 1.05 / (luminance(rgb) + 0.05);
const STEPS = [0, 95, 135, 175, 215, 255];
const in256 = ([r, g, b]) => (r === g && g === b ? [r, g, b].map(() => (r < 8 ? 0 : r > 248 ? 255 : 8 + Math.round(((r - 8) / 247) * 24) * 10)) : [r, g, b].map((v) => STEPS[Math.round((v / 255) * 5)]));
const adjusted = new Map();
const onBlack = (rgb) => (luminance(rgb) + 0.05) / 0.05;
const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
export function readable(color) {
  if (!color || (applied !== "light" && !highContrast())) return color;
  const target = highContrast() ? 7 : 4.5; // high contrast: 7:1 in 24-bit color, 4.5:1 after the step down to 256
  const key = `${applied}:${target}:${color}`;
  if (!adjusted.has(key)) {
    const base = channels(color);
    let rgb = base;
    if (applied === "light") {
      for (let scale = 1; scale > 0 && (onWhite(rgb) < target || onWhite(in256(rgb)) < 4.5); scale -= 0.02) rgb = base.map((v) => Math.round(v * scale));
    } else {
      // on dark, a color too deep for high contrast is lifted toward white instead
      for (let lift = 0; lift < 1 && (onBlack(rgb) < target || onBlack(in256(rgb)) < 4.5); lift += 0.02) rgb = base.map((v) => Math.round(v + (255 - v) * lift));
    }
    adjusted.set(key, hex(rgb));
  }
  return adjusted.get(key);
}

// Text where `backticks` mark something to type: shown in the accent color on a faint violet
// background, like code in docs. Used for the tour's cards; `plain` shows the text as it is.
export function Marked({ text, plain = false, ...props }) {
  if (plain) return React.createElement(Text, props, text);
  const parts = text.split(/`([^`]+)`/);
  return React.createElement(
    Text,
    props,
    ...parts.map((part, i) => (i % 2 ? React.createElement(Text, { key: i, color: theme.accent, backgroundColor: theme.mark, bold: true }, part) : part))
  );
}

// the key at the start of a hint segment: "enter", "esc", "/add", "↑/↓", "any key", "q"…; the
// longer key names come from the locale ("échap", "dowolny klawisz")
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const keyPattern = () => new RegExp(`^(${[...t("keyHints.keyNames").split("|").map((name) => escapeRegExp(name).replace(/ /g, "[ \u00a0]")), "↑/↓", "←/→", "\\/\\S*", "[\\p{L}\\d]"].join("|")})(?=[\\s,]|$)`, "u");

// A footer like "enter submit · / commands · esc quit": each key stands out, the words after it
// stay quiet, and the dots between them fade back. A narrow pane wraps it between hints, never
// between a key and what it does.
export function KeyHints({ text }) {
  const parts = text.split(" · ").map((part) => part.replace(/ /g, "\u00a0"));
  const KEY = keyPattern();
  return React.createElement(
    Text,
    null,
    ...parts.flatMap((part, i) => {
      const key = KEY.exec(part)?.[0];
      const rest = key ? part.slice(key.length) : part;
      return [
        i > 0 && React.createElement(Text, { key: `s${i}`, color: theme.separator }, " · "),
        key && React.createElement(Text, { key: `k${i}`, color: theme.text }, key),
        React.createElement(Text, { key: `r${i}`, color: theme.hint }, rest)
      ].filter(Boolean);
    })
  );
}

// every full-width panel (card, stats, settings…) shares this width
export const PANEL_WIDTH = 72;
const MIN_PANEL_WIDTH = 30;

// How many terminal cells text takes: CJK characters and emoji take two. Close enough for labels
// and deck names; whole characters (not UTF-16 halves) are counted, so an emoji is never cut in two.
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\p{Extended_Pictographic}]/u;
export const cellWidth = (text) => Array.from(text).reduce((sum, ch) => sum + (WIDE.test(ch) ? 2 : 1), 0);
export function cutToWidth(text, cells) {
  if (cellWidth(text) <= cells) return text;
  let out = "";
  for (const ch of text) {
    if (cellWidth(out + ch) > cells - 1) break;
    out += ch;
  }
  return `${out.trimEnd()}…`; // "Übers Ziel…", not "Übers Ziel …"
}

// how many lines a text takes in a column this wide, wrapped at its spaces
export function linesIn(text, width) {
  let lines = 1;
  let used = 0;
  for (const word of text.split(" ")) {
    const size = cellWidth(word);
    if (used && used + 1 + size > width) [lines, used] = [lines + 1, 0];
    used += (used ? 1 : 0) + size;
    while (used > width) [lines, used] = [lines + 1, used - width];
  }
  return lines;
}

// A panel's top edge with a label set into its right corner, like a title on the border: the card's
// direction ("EN → PL"), the deck's name, the settings' title
export function CardTop({ label, width, color }) {
  const tail = 2;
  const room = Math.max(4, width - 2 - tail - 4); // a label too long for a narrow window is cut short
  const tag = ` ${cutToWidth(label, room)} `;
  const dashes = Math.max(0, width - 2 - cellWidth(tag) - tail);
  return html`
    <${Text}>
      <${Text} color=${color}>╭${"─".repeat(dashes)}<//>
      <${Text} dimColor>${tag}<//>
      <${Text} color=${color}>${"─".repeat(tail)}╮<//>
    <//>
  `;
}

// "2 Freezes auf Vorrat · Rekord 0": a narrow window wraps it only at the " · " between phrases, so a
// count never ends one line with its noun on the next. A phrase longer than the line still breaks.
export const keepPhrases = (text) => text.split(" · ").map((phrase) => phrase.replace(/ /g, "\u00a0")).join(" · ");

// The terminal's size, redrawn on every resize. A size the terminal doesn't report (0, or no TTY)
// stays 0: callers treat it as "room enough".
export function useWindow() {
  const { stdout } = useStdout();
  const read = () => ({ columns: stdout?.columns || 0, rows: stdout?.rows || 0 });
  const [size, setSize] = useState(read);
  useEffect(() => {
    if (!stdout?.on) return undefined;
    const onResize = () => setSize(read());
    stdout.on("resize", onResize);
    return () => stdout.off("resize", onResize);
  }, [stdout]);
  return size;
}

// the panel width for this terminal: PANEL_WIDTH, or less in a narrow window
export function usePanelWidth() {
  const { columns } = useWindow();
  return Math.max(MIN_PANEL_WIDTH, Math.min((columns || PANEL_WIDTH + 2) - 2, PANEL_WIDTH));
}

// Below this the quiz leaves the dragon out on its own, whatever the look: in a shorter window the
// moving screen would be taller than the window (and Ink redraws such a frame by clearing the
// terminal), in a narrower one the dragon leaves the header's lines no room
export const ROWS_FOR_DRAGON = 24;
export const COLUMNS_FOR_DRAGON = 60; // below this the dragon also pushes the quiz past 24 rows in German and French
export function useRoomForDragon() {
  const { columns, rows } = useWindow();
  return (!rows || rows >= ROWS_FOR_DRAGON) && (!columns || columns >= COLUMNS_FOR_DRAGON);
}

// A thin line: the filled part in `color`, the rest as a dim track. Plain box-drawing characters render
// at exactly one cell in every terminal font, unlike the geometric-shape glyphs a font may substitute.
export function Bar({ value, max, width = 10, color = theme.accent }) {
  const filled = max > 0 ? Math.round(width * Math.min(value / max, 1)) : 0;
  return html`<${Text}><${Text} color=${color}>${"━".repeat(filled)}<//><${Text} color=${theme.track}>${"━".repeat(width - filled)}<//><//>`;
}

// Like Bar, but the fill slides to its new value one cell at a time instead of jumping.
export function AnimatedBar({ value, max, width = 10, color = theme.accent, stepMs = 45 }) {
  const target = max > 0 ? Math.round(width * Math.min(value / max, 1)) : 0;
  const [filled, setFilled] = useState(0);
  useEffect(() => {
    const id = setInterval(() => {
      setFilled((f) => {
        if (f === target) {
          clearInterval(id);
          return f;
        }
        return f + Math.sign(target - f);
      });
    }, stepMs);
    return () => clearInterval(id);
  }, [target, stepMs]);
  return html`<${Text}><${Text} color=${color}>${"━".repeat(filled)}<//><${Text} color=${theme.track}>${"━".repeat(Math.max(0, width - filled))}<//><//>`;
}

// Text that types itself in. The hidden tail is padded with spaces so the layout doesn't jump while typing.
export function Typewriter({ text, dimColor = false, color, charsPerTick = 2, tickMs = 30 }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    setShown(0);
    const id = setInterval(() => {
      setShown((n) => {
        if (n >= text.length) {
          clearInterval(id);
          return n;
        }
        return n + charsPerTick;
      });
    }, tickMs);
    return () => clearInterval(id);
  }, [text, charsPerTick, tickMs]);
  const visible = text.slice(0, shown);
  return html`<${Text} color=${color} dimColor=${dimColor}>${shown >= text.length ? text : visible + " ".repeat(text.length - visible.length)}<//>`;
}
