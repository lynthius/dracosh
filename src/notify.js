import { execFile } from "node:child_process";
import { onPath } from "./player.js";

// A new card while you're in another window: a Notification Center banner on macOS, a desktop
// notification through notify-send on Linux, the terminal's bell elsewhere and wherever the native way
// doesn't work. Over SSH a desktop notification would show on the remote screen: the bell instead.

export function findNotifier({ platform = process.platform, has = onPath, env = process.env } = {}) {
  if (env.SSH_CONNECTION || env.SSH_TTY) return "bell";
  if (platform === "darwin") return "osascript";
  if (platform !== "win32" && has("notify-send")) return "notify-send";
  return "bell";
}

const COMMANDS = {
  // the text goes to AppleScript as an argument, never into the script itself
  osascript: (text) => ["-e", "on run argv", "-e", 'display notification (item 1 of argv) with title "Dracosh"', "-e", "end run", text],
  "notify-send": (text) => ["--app-name=Dracosh", "--", "Dracosh", text]
};
const TIMEOUT_MS = 5_000; // notify-send can wait on a session bus with no notification daemon behind it

// BEL is zero-width, so it doesn't upset Ink's drawing; piped output doesn't get it
const ringBell = () => {
  if (process.stdout.isTTY) process.stdout.write("\x07");
};

// notify(text, { bell }). The bell rings only when asked: Windows Terminal plays the system's sound for
// it by default, which would sound on top of the app's own chime. A native notification that fails (no
// notification daemon) gives way to the bell for the rest of the run.
export function createNotifier({ kind = findNotifier(), run = execFile, bell = ringBell } = {}) {
  let use = kind;
  return {
    notify(text, { bell: ring = true } = {}) {
      if (use === "bell") return void (ring && bell());
      const tried = use;
      const child = run(tried, COMMANDS[tried](text), { windowsHide: true, timeout: TIMEOUT_MS }, (err) => {
        if (!err || use !== tried) return;
        use = "bell";
        if (ring) bell();
      });
      child?.unref?.(); // quitting doesn't wait for it
    }
  };
}

// One notification from a run that ends right after it (dracosh add from a Quick Action): waits for
// it, so quitting doesn't cut it off. → whether it showed
export function notifyOnce(text, { kind = findNotifier(), run = execFile } = {}) {
  if (!COMMANDS[kind]) return Promise.resolve(false);
  return new Promise((resolve) => run(kind, COMMANDS[kind](text), { windowsHide: true, timeout: TIMEOUT_MS }, (err) => resolve(!err)));
}
