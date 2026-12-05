import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { backgroundFromEnv, detectBackground, parseBackground } from "../src/background.js";

test("the terminal's answer tells a light background from a dark one, at any precision", () => {
  assert.equal(parseBackground("\x1b]11;rgb:ffff/ffff/ffff\x1b\\"), "light");
  assert.equal(parseBackground("\x1b]11;rgb:1e1e/1e1e/2e2e\x07"), "dark");
  assert.equal(parseBackground("\x1b]11;rgb:fd/f6/e3\x1b\\"), "light", "Solarized Light, two digits a channel");
  assert.equal(parseBackground("\x1b]11;rgb:0/2/3\x1b\\"), "dark", "one digit a channel");
  assert.equal(parseBackground("\x1b]11;rgba:ffff/ffff/ffff/ffff\x1b\\"), "light");
  assert.equal(parseBackground("\x1b[?62;22c"), null, "no color in the answer");
});

test("COLORFGBG is the fallback: its last number is the background's ANSI color", () => {
  assert.equal(backgroundFromEnv({ COLORFGBG: "0;15" }), "light");
  assert.equal(backgroundFromEnv({ COLORFGBG: "0;default;7" }), "light");
  assert.equal(backgroundFromEnv({ COLORFGBG: "15;0" }), "dark");
  assert.equal(backgroundFromEnv({ COLORFGBG: "15;default" }), null);
  assert.equal(backgroundFromEnv({}), null);
});

// a terminal that answers what it's asked, in order, the way real ones do
function fakeTerminal(answer) {
  const stdin = Object.assign(new EventEmitter(), { isTTY: true, isRaw: false, paused: true });
  stdin.setRawMode = (raw) => (stdin.isRaw = raw);
  stdin.resume = () => (stdin.paused = false);
  stdin.pause = () => (stdin.paused = true);
  const written = [];
  const stdout = {
    isTTY: true,
    write: (text) => {
      written.push(text);
      if (answer !== null) setImmediate(() => stdin.emit("data", Buffer.from(answer, "latin1")));
    }
  };
  return { stdin, stdout, written };
}

test("the background is asked once, and the terminal is left as it was found", async () => {
  const terminal = fakeTerminal("\x1b]11;rgb:ffff/ffff/ffff\x1b\\\x1b[?65;1;9c");
  assert.equal(await detectBackground({ ...terminal, env: {} }), "light");
  assert.deepEqual(terminal.written, ["\x1b]11;?\x1b\\\x1b[c"]);
  assert.equal(terminal.stdin.isRaw, false);
  assert.equal(terminal.stdin.paused, true);
  assert.equal(terminal.stdin.listenerCount("data"), 0, "nothing keeps reading what Ink reads next");
});

test("a terminal that knows no colors still answers DA1: no waiting for the timeout", async () => {
  const terminal = fakeTerminal("\x1b[?1;2c");
  const started = Date.now();
  assert.equal(await detectBackground({ ...terminal, env: { COLORFGBG: "0;15" }, timeoutMs: 5_000 }), "light", "COLORFGBG decides");
  assert.ok(Date.now() - started < 1_000);
});

test("a terminal that answers nothing gets a short timeout; no terminal at all is not asked", async () => {
  const silent = fakeTerminal(null);
  assert.equal(await detectBackground({ ...silent, env: {}, timeoutMs: 20 }), null);
  assert.equal(silent.stdin.listenerCount("data"), 0);
  const piped = fakeTerminal("\x1b]11;rgb:ffff/ffff/ffff\x1b\\\x1b[?1c");
  piped.stdout.isTTY = false;
  assert.equal(await detectBackground({ ...piped, env: { COLORFGBG: "15;0" } }), "dark");
  assert.deepEqual(piped.written, []);
});

test("an answer in pieces, ended with BEL, still counts; a terminal that can't go raw is just not asked", async () => {
  const terminal = fakeTerminal(null);
  terminal.stdout.write = (text) => {
    terminal.written.push(text);
    for (const [i, piece] of ["\x1b]11;rgb:ff", "ff/ffff/ffff\x07\x1b[?6", "2c"].entries()) setTimeout(() => terminal.stdin.emit("data", Buffer.from(piece, "latin1")), i * 5);
  };
  assert.equal(await detectBackground({ ...terminal, env: {}, timeoutMs: 5_000 }), "light");

  const broken = fakeTerminal("\x1b[?1c");
  broken.stdin.setRawMode = () => {
    throw new Error("EIO setRawMode");
  };
  assert.equal(await detectBackground({ ...broken, env: { COLORFGBG: "0;15" } }), "light", "never fatal");
});
