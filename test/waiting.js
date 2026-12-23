import assert from "node:assert/strict";

const STEP_MS = 10;

// Waits at least `ms`, in short steps: on a slow machine, where drawing blocks for longer than a step,
// each one still lets the app take its turn, so a key isn't sent before the last one was handled
export async function wait(ms) {
  let left = ms;
  do {
    await new Promise((resolve) => setTimeout(resolve, Math.min(left, STEP_MS))); // a turn even for 0 ms
    left -= STEP_MS;
  } while (left > 0);
}

// Waits until `check()` holds, however slow the machine; gives up after a while and lets the test's own
// assertion say what's wrong
export async function eventually(check, ms = 10_000) {
  for (const started = Date.now(); !check() && Date.now() - started < ms; ) await wait(25);
}

// A promise the test lets through when it's ready: `await gate` in a fake server, `gate.release()` in the test
export function held() {
  let release;
  return Object.assign(new Promise((resolve) => (release = resolve)), { release });
}

// `sees(pattern)` for a fake terminal: waits until the screen shows it
export const seer = (screen) => async (pattern, message) => {
  await eventually(() => pattern.test(screen()));
  assert.match(screen(), pattern, message);
};
