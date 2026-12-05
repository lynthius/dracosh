import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";

process.env.FORCE_COLOR = "1"; // colors on, as in a terminal, before Ink loads
const { default: React } = await import("react");
const { Box, render } = await import("ink");
const { Text, theme } = await import("../src/ui/kit.js");

// renders a component once, on a fake 80-column terminal, and returns its lines without colors
async function frame(element, { stdin } = {}) {
  const stdout = Object.assign(new PassThrough(), { columns: 80, rows: 20, isTTY: true });
  let output = "";
  stdout.on("data", (chunk) => String(chunk).replace(/\x1b\[[\d;?]*[a-zA-Z]/g, "").trim() && (output = String(chunk))); // the last frame with anything in it
  const app = render(element, { stdout, ...(stdin && { stdin }), debug: true, patchConsole: false });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const shown = output; // before unmounting, which writes a last cursor code
  app.unmount();
  return shown.replace(/\x1b\[[\d;?]*[a-zA-Z]/g, "").split("\n");
}

test("a wrapped line never starts with the space left over from the line above", async () => {
  // "aaa" fills the 3 columns exactly, which is when Ink pushes the space to the next line
  const plain = await frame(React.createElement(Box, { width: 3 }, React.createElement(Text, null, "aaa bbb ccc")));
  assert.deepEqual(plain.filter(Boolean), ["aaa", "bbb", "ccc"]);

  // the same with colored pieces inside: only the outermost Text wraps
  const nested = React.createElement(Text, null, "Press ", React.createElement(Text, { color: theme.accent }, "Enter"), " now for the next card");
  const lines = await frame(React.createElement(Box, { width: 9 }, nested));
  assert.ok(lines.filter(Boolean).every((line) => !line.startsWith(" ")), lines.join("|"));
});

test("a space that is drawn (the answer line's cursor) stays at the start of a wrapped line", async () => {
  const cursor = React.createElement(Text, { inverse: true }, " ");
  const stdout = Object.assign(new PassThrough(), { columns: 80, rows: 20, isTTY: true });
  let output = "";
  stdout.on("data", (chunk) => (output = String(chunk)));
  const app = render(React.createElement(Box, { width: 3 }, React.createElement(Text, null, "abc", cursor)), { stdout, debug: true, patchConsole: false });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const shown = output;
  app.unmount();
  assert.match(shown, /\x1b\[7m \x1b\[27m/);
});

test("text with line breaks of its own keeps its indentation", async () => {
  const lines = await frame(React.createElement(Text, null, "one\n  two"));
  assert.ok(lines.includes("  two"), lines.join("|"));
});

test("the session summary renders, its today row whole", async () => {
  const { Summary } = await import("../src/ui/Summary.js");
  const stats = { streak: { days: 5, atRisk: false }, today: { correct: 20, goalMet: true }, goal: 20, companion: { index: 2, element: null } };
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} }); // it waits for a key
  const lines = await frame(React.createElement(Summary, { stats, totals: { asked: 6, correct: 4 }, bestCombo: 3, onDone: () => {} }), { stdin });
  assert.ok(lines.some((line) => line.includes("20/20")), JSON.stringify(lines));
});

test("a dragged-in file's path is read as the terminal pasted it", async () => {
  const { cleanPath } = await import("../src/ui/Import.js");
  const { homedir } = await import("node:os");
  const { join } = await import("node:path");
  const unix = { windows: false };
  assert.equal(cleanPath("/tmp/My\\ Spanish.csv ", unix), "/tmp/My Spanish.csv", "spaces escaped");
  assert.equal(cleanPath("'/tmp/My Spanish.csv'", unix), "/tmp/My Spanish.csv", "in quotes");
  assert.equal(cleanPath("file:///tmp/My%20Spanish.csv", unix), "/tmp/My Spanish.csv");
  assert.equal(cleanPath("~/decks/a.apkg"), join(homedir(), "decks", "a.apkg"));
  assert.equal(cleanPath("   "), "");

  const windows = { windows: true };
  assert.equal(cleanPath("C:\\Users\\me\\deck.csv", windows), "C:\\Users\\me\\deck.csv", "a backslash separates folders");
  assert.equal(cleanPath('"C:\\My Files\\deck.csv"', windows), "C:\\My Files\\deck.csv", "in quotes");
  assert.equal(cleanPath("file:///C:/My%20Files/deck.csv", windows), "C:\\My Files\\deck.csv");
});

test("Tab in a card line goes to its next part, starting the part that isn't there yet", async () => {
  const { nextPart } = await import("../src/ui/AnswerInput.js");
  assert.deepEqual(nextPart("kot", 3), { value: "kot = ", cursor: 6 });
  assert.deepEqual(nextPart("kot = cat", 9), { value: "kot = cat // ", cursor: 13 });
  assert.deepEqual(nextPart("kot = cat", 1), { value: "kot = cat", cursor: 6 }, "from the front to the back");
  assert.deepEqual(nextPart("kot = cat // Mój kot", 7), { value: "kot = cat // Mój kot", cursor: 13 });
  assert.deepEqual(nextPart("kot = cat // Mój kot", 15), { value: "kot = cat // Mój kot", cursor: 0 }, "and round to the front");
});

test("/add opens on the deck list, or straight in a deck when one is given", async () => {
  const { AddCard } = await import("../src/ui/AddCard.js");
  const stdin = () => Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  const actions = { ownDecks: async () => [{ name: "Spanish", cards: 3, directions: "forward" }], languagesOf: async () => ({ front: "es", back: "en", guessed: false }), existingCard: async () => null };
  const list = await frame(React.createElement(AddCard, { current: "Spanish", actions, onDone: () => {} }), { stdin: stdin() });
  assert.ok(list.some((line) => line.includes("+ New deck")), list.join("\n"));
  const into = await frame(React.createElement(AddCard, { current: "Spanish", actions, onDone: () => {}, into: "Spanish" }), { stdin: stdin() });
  assert.ok(into.some((line) => line.includes("Add a card · Spanish")), into.join("\n"));
});

test("where no sound plays (Windows), Settings leaves Sound, Read aloud, Voice and Volume out", async () => {
  const { Settings } = await import("../src/ui/Settings.js");
  const { DEFAULTS } = await import("../src/settings.js");
  const stdin = () => Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  const shown = async (sounds) => (await frame(React.createElement(Settings, { settings: DEFAULTS, sounds, onChange: () => {}, onClose: () => {} }), { stdin: stdin() })).join("\n");
  const withSounds = await shown(true);
  assert.match(withSounds, /Sound/);
  assert.match(withSounds, /Volume/);
  const without = await shown(false);
  assert.doesNotMatch(without, /Sound\b|Volume|Read aloud|Voice/);
  assert.match(without, /Daily goal|Rhythm/i, "the other rows stay");
});

// In a window no taller than what's drawn, Ink redraws by clearing the terminal: in Terminal.app that
// flickers and wipes the scrollback. These screens stay within 23 rows of a 24-row window (one taller
// than the last counts as leaving full screen, which clears too), the app's blank line above included.
const ROWS_LEFT = 23 - 1;
test("settings fit a 24-row window in every language, whichever row's hint shows", async () => {
  const { Settings } = await import("../src/ui/Settings.js");
  const { DEFAULTS } = await import("../src/settings.js");
  const { LANGUAGES, setLanguage } = await import("../src/i18n.js");
  const stdin = () => Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  try {
    for (const lang of Object.keys(LANGUAGES)) {
      setLanguage(lang);
      for (let row = 0; row < 16; row++) { // every row
        const lines = await frame(React.createElement(Settings, { settings: DEFAULTS, sounds: true, startRow: row, onAction: () => {}, onChange: () => {}, onClose: () => {} }), { stdin: stdin() });
        const height = lines.join("\n").trimEnd().split("\n").length;
        assert.ok(height <= ROWS_LEFT, `${lang}, row ${row}: ${height} lines`);
      }
    }
  } finally {
    setLanguage("en");
  }
});

test("the ring's ceremony fits a 24-row window while it moves", async () => {
  const { TheOne } = await import("../src/ui/TheOne.js");
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  setTimeout(() => stdin.write("x"), 10); // straight to the end, where the title and its line show
  const lines = await frame(React.createElement(TheOne, { play: () => {}, onClose: () => {} }), { stdin });
  assert.match(lines.join("\n"), /The One/);
  assert.ok(lines.join("\n").trimEnd().split("\n").length <= ROWS_LEFT);
});

test("/companion takes a dragon back to its green look, and says how only when it has an element", async () => {
  const { Companion } = await import("../src/ui/Companion.js");
  const stdin = () => Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  let asked = 0;
  const withElement = stdin();
  setTimeout(() => withElement.write("g"), 10);
  const shown = (await frame(React.createElement(Companion, { current: 2, best: 40, element: "fire", onDefaultLook: () => asked++, onClose: () => {} }), { stdin: withElement })).join("\n");
  assert.equal(asked, 1);
  assert.match(shown, /g[ \u00a0]green[ \u00a0]dragon/);
  const plain = stdin();
  setTimeout(() => plain.write("d"), 10);
  const without = (await frame(React.createElement(Companion, { current: 2, best: 40, element: null, onDefaultLook: () => asked++, onClose: () => {} }), { stdin: plain })).join("\n");
  assert.equal(asked, 1, "nothing to go back from");
  assert.doesNotMatch(without, /green[ \u00a0]dragon/);
});

test("/companion switches the quiz between the dragon and the compact look, and says which it is", async () => {
  const { Companion } = await import("../src/ui/Companion.js");
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  const picked = [];
  setTimeout(() => input.write("c"), 10);
  const shown = (await frame(React.createElement(Companion, { current: 0, best: 0, look: "dragon", onLook: (look) => picked.push(look), onClose: () => {} }), { stdin: input })).join("\n");
  assert.deepEqual(picked, ["compact"]);
  assert.match(shown, /In the quiz: with the dragon/);
  assert.match(shown, /c[ \u00a0]quiz[ \u00a0]look/);

  const back = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  setTimeout(() => back.write("c"), 10);
  const both = (await frame(React.createElement(Companion, { current: 2, best: 40, element: "fire", look: "compact", onLook: (look) => picked.push(look), onDefaultLook: () => {}, onClose: () => {} }), { stdin: back })).join("\n");
  assert.deepEqual(picked, ["compact", "dragon"]);
  assert.match(both, /In the quiz: compact, without the dragon/);
  assert.match(both, /c[ \u00a0]quiz[ \u00a0]look .*g[ \u00a0]green[ \u00a0]dragon/s);

  const none = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  setTimeout(() => none.write("c"), 10);
  const plain = (await frame(React.createElement(Companion, { current: 0, best: 0, onClose: () => {} }), { stdin: none })).join("\n");
  assert.equal(picked.length, 2, "no switch without onLook");
  assert.doesNotMatch(plain, /In the quiz|quiz[ \u00a0]look/);
});

test("high contrast draws dim text in the hint color instead, at full strength", async () => {
  const { applyTheme } = await import("../src/ui/kit.js");
  const raw = async () => {
    const stdout = Object.assign(new PassThrough(), { columns: 80, rows: 20, isTTY: true });
    let output = "";
    stdout.on("data", (chunk) => String(chunk).includes("quiet") && (output = String(chunk)));
    const app = render(React.createElement(Text, { dimColor: true }, "quiet"), { stdout, debug: true, patchConsole: false });
    await new Promise((resolve) => setTimeout(resolve, 50));
    app.unmount();
    return output;
  };
  try {
    assert.match(await raw(), /\x1b\[2m/, "dim as usual");
    applyTheme("dark", "contrast");
    assert.doesNotMatch(await raw(), /\x1b\[2m/, "no dim in high contrast");
  } finally {
    applyTheme("dark");
  }
});
