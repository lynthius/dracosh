import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, test } from "node:test";
import { eventually, wait } from "./waiting.js";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
after(() => rmSync(process.env.DRACOSH_HOME, { recursive: true, force: true }));
const { default: React } = await import("react");
const { render } = await import("ink");
const { App } = await import("../src/ui/App.js");
const { createSession } = await import("../src/session.js");
const { DEFAULTS } = await import("../src/settings.js");
const { DEMO_WORDS } = await import("../src/demo.js");
const { setLanguage } = await import("../src/i18n.js");


// the whole app on a fake terminal, in memory; `writes` counts every frame it draws
async function app(settings = {}, { columns = 80, rows = 24, library } = {}) {
  const state = { items: {}, newToday: { date: "", count: 0 }, hatched: true };
  const all = { ...DEFAULTS, sound: false, tips: "off", ...settings };
  const session = createSession({ loadWords: async () => ({ words: DEMO_WORDS }), state, getSettings: () => all, save: async () => {} });
  const stdout = Object.assign(new PassThrough(), { columns, rows, isTTY: true });
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  const counter = { writes: 0, tallest: 0, last: "", frames: [] };
  stdout.on("data", (chunk) => {
    counter.writes++;
    const frame = String(chunk).replace(/\x1b\[[\d;?]*[a-zA-Z]/g, "");
    counter.frames.push(frame);
    if (!frame.trim()) return;
    counter.last = frame;
    counter.tallest = Math.max(counter.tallest, frame.replace(/\n+$/, "").split("\n").length);
  });
  const asked = [];
  const played = [];
  const alerts = new Proxy({}, { get: (_, name) => (name === "play" ? (sound) => played.push(sound) : name === "ask" ? () => asked.push(Date.now()) : () => {}) });
  const ink = render(React.createElement(App, { session, deck: "Demo", initialSettings: all, alerts, persistSettings: async () => {}, library }), { stdout, stdin, debug: true, patchConsole: false, exitOnCtrlC: false });
  // the first card is asked once the words are in: waits for its answer line, however slow the machine
  for (let tries = 0; tries < 100 && !/❯/.test(counter.last); tries++) await wait(50);
  await wait(200); // the field listens for keys a moment after it's drawn; on a slow machine the first ones get lost
  const type = async (text) => {
    for (const ch of text) {
      stdin.write(ch);
      await wait(10);
    }
  };
  return { counter, asked, played, type, stdin, stdout, unmount: () => ink.unmount() };
}

test("a screen with no clock on it isn't redrawn while it waits, so a short window keeps its scrollback", async () => {
  const { counter, type, stdin, unmount } = await app();
  try {
    await type("/help");
    stdin.write("\r");
    for (let tries = 0; tries < 100 && !/How it works/.test(counter.last); tries++) await wait(50); // the help screen is drawn
    // a slow machine may still be finishing the switch: wait until the screen settles
    let seen = -1;
    for (let tries = 0; tries < 20 && counter.writes !== seen; tries++) {
      seen = counter.writes;
      await wait(150);
    }
    const before = counter.writes;
    await wait(1_000);
    // on failure, the lines that changed between the frames drawn while it should have stayed still
    const changed = counter.frames.slice(before - 1).flatMap((frame, i, all) => (i ? frame.split("\n").filter((line) => !all[i - 1].split("\n").includes(line)) : []));
    assert.equal(counter.writes, before, `no redraws on /help; changed: ${JSON.stringify(changed.slice(0, 12))}`);
    stdin.write("\x1b"); // back to the quiz: the clock runs again
    await wait(200);
    const back = counter.writes;
    await wait(800);
    assert.ok(counter.writes > back, "the quiz screen moves");
  } finally {
    unmount();
  }
});

test("the next card still comes on time while such a screen is open", async () => {
  const { asked, type, stdin, unmount } = await app({ everyMs: 1_500 });
  try {
    await type("zzz");
    stdin.write("\r"); // a wrong answer, then the wait for the next card
    await wait(500);
    await type("/stats");
    stdin.write("\r");
    await wait(2_500);
    assert.equal(asked.length, 1, "the new card was announced");
  } finally {
    unmount();
  }
});

// In a window no taller than what's drawn, Ink redraws by clearing the terminal: the quiz, which moves,
// stays within a 24-row window (Terminal.app's default), in the longest language, with a tip under it
test("a wrong answer with its example and a tip under it fits a 24-row window", async () => {
  setLanguage("de");
  const { counter, type, stdin, unmount } = await app({ tips: "always" });
  try {
    await type("zzz");
    stdin.write("\r");
    await wait(1_500); // the tip types itself in
    assert.ok(counter.tallest <= 23, `${counter.tallest} lines`);
  } finally {
    unmount();
    setLanguage("en");
  }
});

test("/add with cards added and AI help on fits a 24-row window, in every language", async () => {
  const manage = await import("../src/manage.js");
  for (const lang of ["en", "pl", "de", "fr", "uk"]) {
    const name = `Deck ${lang}`;
    await manage.startDeck({ name });
    const url = "http://127.0.0.1:9/v1"; // nothing answers: the longest line under the field
    setLanguage(lang);
    const { counter, type, stdin, unmount } = await app({ language: lang, ai: { provider: "ollama", model: "m", url } }, { library: { ...manage, ownDecks: async () => [{ name, cards: 0 }] } });
    try {
      await type("/add");
      stdin.write("\r");
      await wait(200);
      stdin.write("\r"); // the deck
      await wait(200);
      counter.tallest = 0;
      for (let n = 0; n < 7; n++) {
        await type(`w${n} = o${n}`);
        stdin.write("\r");
        await eventually(() => counter.last.includes(`✓ w${n} = o${n}`)); // saved, and the field is empty again
        await wait(80);
      }
      await type("some = ");
      await wait(900);
      assert.match(counter.last, /w6 = o6/, lang);
      assert.ok(counter.tallest <= 23, `${lang}: ${counter.tallest} lines`);
    } finally {
      unmount();
      setLanguage("en");
    }
  }
});

test("the compact look keeps the header's lines and leaves the dragon out", async () => {
  const { counter, unmount } = await app({ look: "compact" });
  try {
    const screen = counter.last;
    assert.match(screen, /Dracosh +Demo/);
    assert.match(screen, /no streak yet/);
    assert.match(screen, /today .*0\/20/);
    assert.doesNotMatch(screen, /▄▄▄▄/, "no dragon");
  } finally {
    unmount();
  }
});

// the screen once it shows `pattern`, however slow the machine
async function shown(counter, pattern) {
  for (let tries = 0; tries < 100 && !pattern.test(counter.last); tries++) await wait(50);
  return counter.last;
}

test("in a window too short or too narrow for the dragon, the quiz leaves it out and keeps the header's lines", async () => {
  for (const size of [{ rows: 20 }, { columns: 40 }]) {
    const { counter, unmount } = await app({}, size);
    try {
      const screen = counter.last;
      assert.match(screen, /Dracosh +Demo/, JSON.stringify(size));
      assert.match(screen, /today .*0\/20/);
      assert.doesNotMatch(screen, /▄▄▄▄/, `no dragon in ${JSON.stringify(size)}`);
    } finally {
      unmount();
    }
  }
});

test("the dragon comes back when the window grows", async () => {
  const { counter, stdout, unmount } = await app({}, { rows: 20 });
  try {
    assert.doesNotMatch(counter.last, /▄▄▄▄/);
    stdout.rows = 30;
    stdout.emit("resize");
    assert.match(await shown(counter, /▄▄▄▄/), /▄▄▄▄/);
  } finally {
    unmount();
  }
});

test("in a narrow window the countdown keeps its time on the same line", async () => {
  for (const columns of [36, 30]) {
    const { counter, type, stdin, unmount } = await app({}, { columns });
    try {
      await type("zzz");
      stdin.write("\r");
      const screen = await shown(counter, /next card in/);
      assert.match(screen, /next card in \d+:\d\d/, `${columns} columns`);
    } finally {
      unmount();
    }
  }
});

test("in a narrow, tall window /badges has two columns and /stats wraps a value under itself", async () => {
  const { counter, type, stdin, unmount } = await app({}, { columns: 46, rows: 40 });
  try {
    await type("/badges");
    stdin.write("\r");
    const badges = await shown(counter, /Hello!/);
    assert.match(badges, /Hello! +○ /, "a second column beside the first");
    assert.match(badges, /First steps/, "a short name isn't cut");
    stdin.write("\x1b");
    await wait(200);
    await type("/stats");
    stdin.write("\r");
    const stats = await shown(counter, /Stats/);
    const lines = stats.split("\n");
    const cards = lines.findIndex((line) => /│  cards  /.test(line));
    assert.ok(cards >= 0, stats);
    assert.match(lines[cards + 1], /│ {13}\S/, "the value's second line starts under the value");
  } finally {
    unmount();
  }
});

test("in a narrow, short window /badges keeps three columns, so it still fits", async () => {
  const { counter, type, stdin, unmount } = await app({}, { columns: 46, rows: 24 });
  try {
    await type("/badges");
    stdin.write("\r");
    await shown(counter, /Hello!/);
    await wait(200);
    assert.ok(counter.last.replace(/\n+$/, "").split("\n").length <= 23, counter.last);
  } finally {
    unmount();
  }
});

const height = (frame) => frame.split("\n").length; // the blank line under a screen counts too
const LANGS = ["en", "pl", "de", "fr", "uk"];

test("the / menu, /help, /companion and /stats fit an 80×24 window in every language", async () => {
  for (const lang of LANGS) {
    setLanguage(lang);
    const { counter, type, stdin, unmount } = await app();
    try {
      await type("/");
      await shown(counter, /\/add/);
      for (let i = 0; i < 13; i++) stdin.write("\x1b[B"), await wait(10);
      await shown(counter, /❯ \/quit/);
      assert.match(counter.last, /↑ \//, `${lang}: the menu scrolled`);
      stdin.write("\x1b");
      await wait(100);
      for (const command of ["/help", "/companion", "/stats"]) {
        await type(command);
        stdin.write("\r");
        await wait(100);
        for (let i = 0; i < 3; i++) stdin.write("\x1b[C"), await wait(30);
        stdin.write("\x1b");
        await wait(150);
      }
      const tallest = Math.max(...counter.frames.map(height));
      assert.ok(tallest <= 23, `${lang}: ${tallest} lines\n${counter.frames.find((frame) => height(frame) === tallest)}`);
    } finally {
      unmount();
      setLanguage("en");
    }
  }
});

test("/help shows everything on one screen where it fits, and in pages where it doesn't", async () => {
  const { pagesOf } = await import("../src/ui/Help.js");
  const rows = (...heights) => heights.map((h) => ({ height: h, node: h }));
  const sections = [{ title: "a", rows: rows(1, 1) }, { title: "b", rows: rows(3, 3, 3) }, { title: "c", rows: rows(1) }];
  const shape = (pages) => pages.map((page) => page.map(({ title, rows: list }) => `${title}${list.length}`).join(" "));
  assert.deepEqual(shape(pagesOf(sections, Infinity)), ["a2 b3 c1"]);
  assert.deepEqual(shape(pagesOf(sections, 11)), ["a2", "b3", "c1"]);
  assert.deepEqual(shape(pagesOf(sections, 8)), ["a2", "b2", "b1 c1"], "a section longer than a page goes on");
});

test("esc after a reveal records nothing: it lights the keys, and a second one quits", async () => {
  const { counter, stdin, unmount } = await app();
  try {
    await wait(300); // an empty Enter right after the card appears is ignored
    stdin.write("\r");
    await shown(counter, /Did you know it/);
    await wait(500);
    stdin.write("\x1b");
    assert.match(await shown(counter, /Esc again to quit/), /Did you know it/);
    assert.match(counter.last, /0\/20/);
    stdin.write("2");
    await shown(counter, /1\/20/);
    assert.doesNotMatch(counter.last, /Esc again/);
    stdin.write("\x1b"); // the first Esc on this screen, however soon
    await wait(300);
    assert.doesNotMatch(counter.last, /Session over/);
  } finally {
    unmount();
  }
});

test("an esc before the reveal doesn't make the first one after it quit", async () => {
  const { counter, stdin, unmount } = await app();
  try {
    await wait(300);
    stdin.write("\x1b");
    await shown(counter, /Esc again to quit/);
    stdin.write("\r");
    await shown(counter, /Did you know it/);
    await wait(400);
    stdin.write("\x1b");
    assert.match(await shown(counter, /Esc again to quit/), /Did you know it/);
  } finally {
    unmount();
  }
});

test("opening the / menu between cards doesn't unlock the badges again", async () => {
  const { counter, played, stdin, unmount } = await app();
  try {
    await wait(300);
    stdin.write("\r");
    await shown(counter, /Did you know it/);
    await wait(400);
    stdin.write("2"); // the first right answer: Hello!
    for (let tries = 0; tries < 100 && !played.some((name) => /^badge/.test(name)); tries++) await wait(50);
    await wait(1_500);
    const before = played.filter((name) => /^badge/.test(name)).length;
    assert.ok(before > 0);
    stdin.write("/");
    await shown(counter, /\/settings/);
    assert.doesNotMatch(counter.last, /Hello!/, "the menu takes its place");
    stdin.write("\x1b");
    await wait(2_000);
    assert.match(counter.last, /Hello!/);
    assert.equal(played.filter((name) => /^badge/.test(name)).length, before);
  } finally {
    unmount();
  }
});
