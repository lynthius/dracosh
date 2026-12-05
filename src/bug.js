import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { arch, release, version as osVersion } from "node:os";
import { checkAll, report } from "./doctor.js";
import { language, setLanguage } from "./i18n.js";

// `dracosh bug`: a new GitHub issue, filled in with the version, the system, Node, the terminal and the
// doctor's report, in English. Nothing personal: the report's safe lines carry no paths, addresses, names
// or what a server said. Nothing is sent: the browser opens the issue, and the person reads it and decides.

export const ISSUES = "https://github.com/lynthius/dracosh/issues/new";
const PACKAGE = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const quiet = (command, args) => {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3_000 }).trim();
  } catch {
    return "";
  }
};

// "macOS 15.2", "Ubuntu 24.04.1 LTS", "Windows 11 Pro", with the kernel and the processor
export function systemName({ platform = process.platform, run = quiet, readOsRelease = () => readFileSync("/etc/os-release", "utf8") } = {}) {
  let name = "";
  if (platform === "darwin") {
    const version = run("sw_vers", ["-productVersion"]);
    name = version && `macOS ${version}`;
  } else if (platform === "win32") name = osVersion();
  else {
    try {
      name = readOsRelease().match(/^PRETTY_NAME="?([^"\n]*)"?/m)?.[1] ?? "";
    } catch {}
  }
  return `${name || platform} (${platform} ${release()}, ${arch()})`;
}

// what the terminal says it is: iTerm, Apple Terminal, VS Code, kitty, Windows Terminal…
export function terminalName(env = process.env) {
  if (env.WT_SESSION) return "Windows Terminal";
  if (env.TERM_PROGRAM) return [env.TERM_PROGRAM, env.TERM_PROGRAM_VERSION].filter(Boolean).join(" ");
  if (env.KITTY_WINDOW_ID) return "kitty";
  if (env.ALACRITTY_SOCKET || env.ALACRITTY_LOG) return "Alacritty";
  if (env.GNOME_TERMINAL_SCREEN || env.VTE_VERSION) return `VTE ${env.VTE_VERSION ?? ""}`.trim();
  return env.TERM || "unknown";
}

export async function issueBody(settings, { system = systemName(), terminal = terminalName(), node = process.versions.node, checks } = {}) {
  const own = language();
  setLanguage("en"); // the report is read by the person fixing it
  try {
    const doctor = report(checks ?? (await checkAll(settings)), { safe: true });
    return [
      "**What happened?**",
      "",
      "",
      "**What did you expect instead?**",
      "",
      "",
      "**Steps to get there**",
      "1. ",
      "",
      "**System**",
      `- Dracosh ${PACKAGE.version}`,
      `- ${system}`,
      `- Node ${node}`,
      `- Terminal: ${terminal}`,
      `- App language: ${own}`,
      "",
      "**dracosh doctor**",
      "```",
      doctor,
      "```"
    ].join("\n");
  } finally {
    setLanguage(own);
  }
}

// GitHub answers an address much longer than this with an error: the report then stays out
const MAX_URL = 7_000;
export function issueUrl(body) {
  const url = (text) => `${ISSUES}?${new URLSearchParams({ labels: "bug", body: text })}`;
  const full = url(body);
  return full.length <= MAX_URL ? full : url(body.replace(/\*\*dracosh doctor\*\*[\s\S]*$/, "**dracosh doctor**\n(paste what `dracosh doctor` prints)"));
}

// The browser, the system's own way: open (macOS), xdg-open (Linux), the URL handler (Windows). Not over
// SSH (it would open on the other computer) or on Linux with no desktop (xdg-open would start a text
// browser in this terminal): the address is printed either way. The browser is left to start on its
// own; a program still running after a moment counts as opened.
const OPENERS = { darwin: ["open", []], win32: ["rundll32.exe", ["url.dll,FileProtocolHandler"]] };
const SETTLE_MS = 3_000;
export function canOpen({ platform = process.platform, env = process.env } = {}) {
  if (env.SSH_CONNECTION || env.SSH_TTY) return false;
  return platform === "darwin" || platform === "win32" || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
}
export function openInBrowser(url, { platform = process.platform, env = process.env, run = spawn } = {}) {
  if (!canOpen({ platform, env })) return Promise.resolve(false);
  const [command, args] = OPENERS[platform] ?? ["xdg-open", []];
  return new Promise((resolve) => {
    try {
      const child = run(command, [...args, url], { detached: true, stdio: "ignore", windowsHide: true });
      const timer = setTimeout(() => resolve(true), SETTLE_MS);
      timer.unref();
      child.once("error", () => (clearTimeout(timer), resolve(false)));
      child.once("exit", (code) => (clearTimeout(timer), resolve(code === 0)));
      child.unref();
    } catch {
      resolve(false);
    }
  });
}
