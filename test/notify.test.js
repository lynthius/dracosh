import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
const { setLanguage } = await import("../src/i18n.js");
const { createNotifier, findNotifier } = await import("../src/notify.js");
const { createAlerts } = await import("../src/alerts.js");
setLanguage("en");

const only = (...names) => (name) => names.includes(name);

test("macOS shows a banner, Linux uses notify-send when it's there, the rest rings the bell", () => {
  assert.equal(findNotifier({ platform: "darwin", has: only(), env: {} }), "osascript");
  assert.equal(findNotifier({ platform: "linux", has: only("notify-send"), env: {} }), "notify-send");
  assert.equal(findNotifier({ platform: "linux", has: only(), env: {} }), "bell");
  assert.equal(findNotifier({ platform: "win32", has: only("notify-send"), env: {} }), "bell");
});

test("over SSH a desktop notification would show on the remote screen: the bell instead", () => {
  assert.equal(findNotifier({ platform: "linux", has: only("notify-send"), env: { SSH_CONNECTION: "10.0.0.1 52000 10.0.0.2 22" } }), "bell");
  assert.equal(findNotifier({ platform: "darwin", has: only(), env: { SSH_TTY: "/dev/ttys001" } }), "bell");
  assert.equal(findNotifier({ platform: "darwin", has: only(), env: {} }), "osascript");
});

// a stand-in for execFile: notes each run and fails the commands listed in `broken` (`hung` ones time out)
const fake = (broken = [], hung = []) => {
  const runs = [];
  let bells = 0;
  const run = (command, args, options, done) => {
    runs.push([command, ...args]);
    assert.ok(options.timeout > 0, "a notification never waits forever");
    const err = hung.includes(command) ? Object.assign(new Error("timed out"), { killed: true, signal: "SIGTERM" }) : broken.includes(command) ? Object.assign(new Error("failed"), { code: 1, killed: false, signal: null }) : null;
    setImmediate(() => done(err));
    return { unref: () => {} };
  };
  return { runs, run, bell: () => (bells += 1), bells: () => bells };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("the text goes to the notification as an argument, never into a script", async () => {
  const mac = fake();
  createNotifier({ kind: "osascript", ...mac }).notify('"; do shell script "rm"');
  const linux = fake();
  createNotifier({ kind: "notify-send", ...linux }).notify("A new card is waiting");
  await settle();
  assert.equal(mac.runs[0].at(-1), '"; do shell script "rm"');
  assert.ok(mac.runs[0].every((arg, i) => i === mac.runs[0].length - 1 || !arg.includes("rm")));
  assert.deepEqual(linux.runs, [["notify-send", "--app-name=Dracosh", "--", "Dracosh", "A new card is waiting"]], "a text starting with a dash isn't read as an option");
  assert.equal(mac.bells() + linux.bells(), 0);
});

test("a notification that fails rings the bell, and the bell stays for the rest of the run", async () => {
  const linux = fake(["notify-send"]);
  const notifier = createNotifier({ kind: "notify-send", ...linux });
  notifier.notify("one");
  await settle();
  assert.equal(linux.bells(), 1);
  notifier.notify("two");
  await settle();
  assert.equal(linux.runs.length, 1, "notify-send isn't tried again");
  assert.equal(linux.bells(), 2);

  const hung = fake([], ["notify-send"]);
  createNotifier({ kind: "notify-send", ...hung }).notify("one");
  await settle();
  assert.equal(hung.bells(), 1, "one that hangs is given up on too");
});

test("the bell rings only when asked: it would sound on top of the app's own chime", async () => {
  const quiet = fake(["notify-send"]);
  const notifier = createNotifier({ kind: "notify-send", ...quiet });
  notifier.notify("one", { bell: false });
  await settle();
  notifier.notify("two", { bell: false });
  assert.equal(quiet.bells(), 0);
  notifier.notify("three");
  assert.equal(quiet.bells(), 1);
});

test("a new card plays its sound and sends the notification in the app's language, the bell only with sound off", () => {
  const sent = [];
  const played = [];
  const alerts = createAlerts({ player: { play: (file) => played.push(file) }, notifier: { notify: (text, { bell }) => sent.push([text, bell]) } });
  alerts.ask();
  setLanguage("pl");
  alerts.configure({ sound: false });
  alerts.ask();
  setLanguage("en");
  assert.deepEqual(sent, [["A new card is waiting", false], ["Czeka nowa karta", true]]);
  assert.equal(played.length, 1);
  assert.match(played[0], /ask\.wav$/);
});

test("with no sound that can play (Windows, or no player that works), the bell rings even with sound on", () => {
  const sent = [];
  createAlerts({ player: { play: () => {}, silent: true }, notifier: { notify: (text, { bell }) => sent.push(bell) } }).ask();
  assert.deepEqual(sent, [true]);
});
