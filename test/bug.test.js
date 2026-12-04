import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
const { language, setLanguage } = await import("../src/i18n.js");
const { ISSUES, canOpen, issueBody, issueUrl, openInBrowser, systemName, terminalName } = await import("../src/bug.js");
const { checkAll } = await import("../src/doctor.js");
const { AiError } = await import("../src/ai.js");
const { DEFAULTS } = await import("../src/settings.js");

const CHECKS = [
  { status: "ok", label: "Node", detail: "24.1.0", safe: "24.1.0" },
  { status: "ok", label: "Data", detail: join(homedir(), ".dracosh"), safe: "readable" }
];

test("the issue says what Dracosh, the system, Node and the terminal are, with the doctor's report", async () => {
  const body = await issueBody(DEFAULTS, { system: "macOS 15.2 (darwin 24.2.0, arm64)", terminal: "iTerm.app 3.5", node: "24.1.0", checks: CHECKS });
  assert.match(body, /^- Dracosh \d+\.\d+\.\d+$/m);
  assert.match(body, /^- macOS 15\.2 \(darwin 24\.2\.0, arm64\)$/m);
  assert.match(body, /^- Node 24\.1\.0$/m);
  assert.match(body, /^- Terminal: iTerm\.app 3\.5$/m);
  assert.match(body, /```\nDracosh doctor: what works on this computer\n\n  ✓ Node  24\.1\.0\n  ✓ Data  readable\n\nAll good\.\n```$/);
  assert.ok(!body.includes(homedir()), "the home folder, often someone's name, never shows");
});

test("the report is in English, whatever the app speaks, and the app's language comes back", async () => {
  setLanguage("pl");
  const body = await issueBody(DEFAULTS, { system: "x", terminal: "y", checks: [{ status: "off", label: "AI help", detail: "off" }] });
  assert.match(body, /All good\./);
  assert.match(body, /^- App language: pl$/m);
  assert.equal(language(), "pl");
  setLanguage("en");
});

test("the issue goes to the address as text, labelled a bug", () => {
  const url = new URL(issueUrl("a & b\n```x```"));
  assert.equal(`${url.origin}${url.pathname}`, ISSUES);
  assert.equal(url.searchParams.get("labels"), "bug");
  assert.equal(url.searchParams.get("body"), "a & b\n```x```");
});

test("nothing personal reaches the report: no paths, server addresses, voice names or what a server said", async () => {
  writeFileSync(join(process.env.DRACOSH_HOME, "library.json"), "secret words here");
  try {
    const ai = { provider: "custom", model: "ft:gpt:acme:ana", url: "http://ana:pw@ana-mbp.local:8080/v1" };
    const checks = await checkAll(
      { ...DEFAULTS, speak: true, ai, voice: { provider: "elevenlabs", id: "v1", name: "Ana's own voice" } },
      { platform: "darwin", has: (name) => ["afplay", "say"].includes(name), env: {}, online: { listModels: async () => { throw new AiError("offline", { provider: "x", url: ai.url }); }, listVoices: async () => [{ id: "v1", name: "Ana's own voice" }], findVoiceKey: async () => null } }
    );
    const body = await issueBody(DEFAULTS, { system: "x", terminal: "y", checks });
    for (const secret of ["secret words", process.env.DRACOSH_HOME, "ana-mbp", "pw@", "acme", "Ana's own voice"]) assert.ok(!body.includes(secret), `${secret} stays out`);
    assert.match(body, /✗ Data +a file is damaged/);
    assert.match(body, /✗ AI help +custom: offline/);
    assert.match(body, /✓ Voice +ElevenLabs$/m);
  } finally {
    rmSync(join(process.env.DRACOSH_HOME, "library.json"));
  }
});

test("an address too long for GitHub leaves the report out, and says to paste it", () => {
  const long = `**dracosh doctor**\n\`\`\`\n${"x".repeat(9_000)}\n\`\`\``;
  const url = issueUrl(`**System**\n- Node 24\n\n${long}`);
  assert.ok(url.length < 7_000);
  assert.match(new URL(url).searchParams.get("body"), /- Node 24\n\n\*\*dracosh doctor\*\*\n\(paste what `dracosh doctor` prints\)$/);
});

test("the system is named the way people know it", () => {
  assert.match(systemName({ platform: "darwin", run: () => "15.2" }), /^macOS 15\.2 \(darwin /);
  assert.match(systemName({ platform: "linux", readOsRelease: () => 'NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\n' }), /^Ubuntu 24\.04\.1 LTS \(linux /);
  assert.match(systemName({ platform: "linux", readOsRelease: () => { throw new Error("none"); } }), /^linux \(linux /);
  assert.match(systemName({ platform: "darwin", run: () => "" }), /^darwin \(darwin /);
});

test("the terminal is named from what it says about itself", () => {
  assert.equal(terminalName({ TERM_PROGRAM: "iTerm.app", TERM_PROGRAM_VERSION: "3.5.0" }), "iTerm.app 3.5.0");
  assert.equal(terminalName({ WT_SESSION: "abc", TERM_PROGRAM: "vscode" }), "Windows Terminal");
  assert.equal(terminalName({ KITTY_WINDOW_ID: "1", TERM: "xterm-kitty" }), "kitty");
  assert.equal(terminalName({ ALACRITTY_LOG: "/tmp/a.log" }), "Alacritty");
  assert.equal(terminalName({ VTE_VERSION: "7600" }), "VTE 7600");
  assert.equal(terminalName({ TERM: "xterm-256color" }), "xterm-256color");
  assert.equal(terminalName({}), "unknown");
});

test("no browser over SSH, or on Linux with no desktop: just the address", () => {
  assert.equal(canOpen({ platform: "darwin", env: {} }), true);
  assert.equal(canOpen({ platform: "darwin", env: { SSH_CONNECTION: "1 2 3 4" } }), false, "it would open on the other computer");
  assert.equal(canOpen({ platform: "linux", env: {} }), false, "xdg-open would start a text browser in this terminal");
  assert.equal(canOpen({ platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } }), true);
  assert.equal(canOpen({ platform: "linux", env: { DISPLAY: ":0", SSH_TTY: "/dev/pts/1" } }), false);
  assert.equal(canOpen({ platform: "win32", env: {} }), true);
});

test("the browser opens the system's way, on its own, and a failure is said, never thrown", async () => {
  const runs = [];
  // a stand-in for spawn: a child that exits with the given code, or fails to start
  const run = (outcome) => (command, args, options) => {
    runs.push([command, ...args]);
    assert.equal(options.detached, true);
    assert.equal(options.stdio, "ignore");
    const child = Object.assign(new EventEmitter(), { unref: () => {} });
    setImmediate(() => (outcome === "error" ? child.emit("error", new Error("ENOENT")) : child.emit("exit", outcome)));
    return child;
  };
  const desktop = { DISPLAY: ":0" };
  assert.equal(await openInBrowser("https://x/?a=1&b=2", { platform: "darwin", env: {}, run: run(0) }), true);
  assert.equal(await openInBrowser("https://x/", { platform: "linux", env: desktop, run: run(3) }), false);
  assert.equal(await openInBrowser("https://x/", { platform: "linux", env: desktop, run: run("error") }), false);
  assert.equal(await openInBrowser("https://x/?a=1&b=2", { platform: "win32", env: {}, run: run(0) }), true);
  assert.deepEqual(runs, [["open", "https://x/?a=1&b=2"], ["xdg-open", "https://x/"], ["xdg-open", "https://x/"], ["rundll32.exe", "url.dll,FileProtocolHandler", "https://x/?a=1&b=2"]]);
  const throws = () => {
    throw new Error("spawn EINVAL");
  };
  assert.equal(await openInBrowser("https://x/", { platform: "darwin", env: {}, run: throws }), false);
  assert.equal(await openInBrowser("https://x/", { platform: "linux", env: {}, run: run(0) }), false, "no desktop: not even tried");
  assert.equal(runs.length, 4);
});
