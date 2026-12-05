import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, test } from "node:test";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
after(() => rmSync(process.env.DRACOSH_HOME, { recursive: true, force: true }));
const { default: React } = await import("react");
const { render } = await import("ink");
const { App } = await import("../src/ui/App.js");
const { createSession } = await import("../src/session.js");
const { DEFAULTS } = await import("../src/settings.js");
const { DEMO_WORDS } = await import("../src/demo.js");
const { setLanguage } = await import("../src/i18n.js");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// the whole app on a fake terminal, in memory; `writes` counts every frame it draws
async function app(settings = {}) {
  const state = { items: {}, newToday: { date: "", count: 0 }, hatched: true };
  const all = { ...DEFAULTS, sound: false, tips: "off", ...settings };
  const session = createSession({ loadWords: async () => ({ words: DEMO_WORDS }), state, getSettings: () => all, save: async () => {} });
  const stdout = Object.assign(new PassThrough(), { columns: 80, rows: 24, isTTY: true });
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  const counter = { writes: 0, tallest: 0, last: "" };
  stdout.on("data", (chunk) => {
    counter.writes++;
    const frame = String(chunk).replace(/\x1b\[[\d;?]*[a-zA-Z]/g, "");
    if (!frame.trim()) return;
    counter.last = frame;
    counter.tallest = Math.max(counter.tallest, frame.replace(/\n+$/, "").split("\n").length);
  });
  const asked = [];
  const alerts = new Proxy({}, { get: (_, name) => (name === "ask" ? () => asked.push(Date.now()) : () => {}) });
  const ink = render(React.createElement(App, { session, deck: "Demo", initialSettings: all, alerts, persistSettings: async () => {} }), { stdout, stdin, debug: true, patchConsole: false, exitOnCtrlC: false });
  // the first card is asked once the words are in: waits for its answer line, however slow the machine
  for (let tries = 0; tries < 100 && !/❯/.test(counter.last); tries++) await wait(50);
  const type = async (text) => {
    for (const ch of text) {
      stdin.write(ch);
      await wait(10);
    }
  };
  return { counter, asked, type, stdin, unmount: () => ink.unmount() };
}

test("a screen with no clock on it isn't redrawn while it waits, so a short window keeps its scrollback", async () => {
  const { counter, type, stdin, unmount } = await app();
  try {
    await type("/help");
    stdin.write("\r");
    for (let tries = 0; tries < 100 && !/How it works/.test(counter.last); tries++) await wait(50); // the help screen is drawn
    await wait(100);
    const before = counter.writes;
    await wait(1_000);
    assert.equal(counter.writes, before, "no redraws on /help");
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
