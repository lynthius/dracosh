// Is the terminal's background light or dark? Asked once at start, for the auto theme.
//
// The terminal is asked for its background color (OSC 11) and then for its attributes (DA1). Every
// terminal answers DA1, and in order, so its answer means the color reply has come or never will:
// nothing is left to arrive later and show up as typed keys. A terminal that answers neither (an old
// console, a pipe) gets a short timeout, longer over SSH, where answers take a round trip. COLORFGBG,
// set by some terminals, is the fallback. Nothing here can stop the app: any failure means "not known".

const QUERY = "\x1b]11;?\x1b\\\x1b[c";
const COLOR = /\x1b\]11;rgba?:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})/i;
const ATTRIBUTES = /\x1b\[\?[\d;]*c/;
const TIMEOUT_MS = 200;
const SSH_TIMEOUT_MS = 1_000;

// "rgb:ffff/ffff/ffff" (1 to 4 hex digits per channel) to light or dark, by relative luminance
export function parseBackground(reply) {
  const match = COLOR.exec(reply);
  if (!match) return null;
  const [r, g, b] = match.slice(1).map((hex) => {
    const c = parseInt(hex, 16) / (16 ** hex.length - 1);
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "light" : "dark";
}

// "15;0" (foreground;background, ANSI color numbers): 7 and 9 to 15 are light backgrounds
export function backgroundFromEnv(env = process.env) {
  const last = env.COLORFGBG?.split(";").pop();
  if (!last || !/^\d+$/.test(last)) return null;
  const color = Number(last);
  return color === 7 || (color >= 9 && color <= 15) ? "light" : "dark";
}

export function detectBackground({ stdin = process.stdin, stdout = process.stdout, env = process.env, timeoutMs = env.SSH_CONNECTION || env.SSH_TTY ? SSH_TIMEOUT_MS : TIMEOUT_MS } = {}) {
  const fallback = backgroundFromEnv(env);
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") return Promise.resolve(fallback);
  return new Promise((resolve) => {
    let reply = "";
    const wasRaw = stdin.isRaw;
    const finish = () => {
      clearTimeout(timer);
      stdin.removeListener("data", onData);
      try {
        stdin.setRawMode(wasRaw);
        stdin.pause();
      } catch {}
      resolve(parseBackground(reply) ?? fallback);
    };
    const onData = (chunk) => {
      reply += chunk.toString("latin1");
      if (ATTRIBUTES.test(reply)) finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    try {
      stdin.setRawMode(true);
      stdin.on("data", onData);
      stdin.resume();
      stdout.write(QUERY);
    } catch {
      finish();
    }
  });
}
