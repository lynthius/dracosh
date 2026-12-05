import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// The program that plays a .wav on this system: afplay on macOS, paplay, aplay or ffplay on Linux.
// Windows has none: PowerShell, its only built-in way, takes a third of a second to start for each
// sound, so the chime would come late after every answer. With none that works, sounds stay silent.

export const onPath = (name, env = process.env) =>
  (env.PATH ?? "").split(path.delimiter).some((dir) => {
    if (!dir) return false;
    try {
      accessSync(path.join(dir, name), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });

// volume: whether the player takes a level; one that doesn't gets a quieter copy of the sound
const PLAYERS = {
  afplay: { volume: true, args: (file, volume) => ["-v", String(volume), file] },
  // PulseAudio's volume is cubic: the cube root gives the same loudness as afplay's linear level
  paplay: { volume: true, args: (file, volume) => [`--volume=${Math.round(Math.cbrt(volume) * 65536)}`, file] },
  aplay: { volume: false, args: (file) => ["-q", file] },
  ffplay: { volume: true, args: (file, volume) => ["-nodisp", "-autoexit", "-loglevel", "quiet", "-volume", String(Math.round(volume * 100)), file] }
};
const LINUX = ["paplay", "aplay", "ffplay"];
const LINUX_MP3 = ["paplay", "ffplay"]; // aplay reads .wav only; paplay reads .mp3 with libsndfile 1.1+

// whether this system plays sounds at all (Settings leaves Sound, Volume and Read aloud out where it doesn't)
export const PLAYS_SOUNDS = process.platform !== "win32";

// The players on PATH to try, best first. mp3: only those that can play one (a natural voice's file).
export function findPlayers({ platform = process.platform, has = onPath, mp3 = false } = {}) {
  if (platform === "win32") return [];
  return (platform === "darwin" ? ["afplay"] : mp3 ? LINUX_MP3 : LINUX).filter((name) => has(name));
}

// How to run a player for a file at a volume: { command, args }
export function playCommand(name, file, volume, dir) {
  const player = PLAYERS[name];
  return { command: name, args: player.args(player.volume ? file : scaledWav(file, volume, dir), volume) };
}

// play(file, volume, done): plays, then calls done() whether it played or not; returns { kill } to cut
// it off. silent: no player left that works. A player that fails (paplay with no sound server, aplay
// with no sound card) is dropped for the rest of the run and the sound goes to the next one.
// dir: where quieter copies go.
export function createPlayer({ players = findPlayers(), run = execFile, dir } = {}) {
  const left = [...players];
  const play = (file, volume, done = () => {}) => {
    let child = null;
    let stopped = false;
    const start = () => {
      const name = left[0];
      if (!name || stopped) return void done();
      const { command, args } = playCommand(name, file, volume, dir);
      child = run(command, args, (err) => {
        if (!err || stopped || err.killed || err.signal) return void done();
        if (left[0] === name) left.shift();
        start();
      });
    };
    start();
    return {
      kill() {
        stopped = true;
        child?.kill?.();
      }
    };
  };
  return {
    play,
    get silent() {
      return left.length === 0;
    }
  };
}

// A 16-bit PCM .wav (what scripts/make-sounds.js writes) at a lower volume, made once per level in the
// system's temp folder and kept there for the next run, under a name that changes with the sound.
// Written under another name first, so a second Dracosh never plays half a file; made again if the
// system cleans the temp folder meanwhile.
const HEADER = 44;
const sources = new Map(); // file → its contents and a short hash of them, read once a run
export function scaledWav(file, volume, dir = path.join(tmpdir(), "dracosh-sounds")) {
  if (volume >= 1) return file;
  const level = Math.round(volume * 100);
  let part = null;
  try {
    if (!sources.has(file)) {
      const data = readFileSync(file);
      sources.set(file, { data, hash: createHash("sha256").update(data).digest("hex").slice(0, 8) });
    }
    const { data: original, hash } = sources.get(file);
    const out = path.join(dir, String(level), `${path.basename(file, ".wav")}-${hash}.wav`);
    if (existsSync(out)) return out;
    const data = Buffer.from(original);
    for (let at = HEADER; at + 1 < data.length; at += 2) data.writeInt16LE(Math.round((data.readInt16LE(at) * level) / 100), at);
    mkdirSync(path.dirname(out), { recursive: true });
    part = `${out}.${process.pid}.part`;
    writeFileSync(part, data);
    try {
      renameSync(part, out);
    } catch (err) {
      rmSync(part, { force: true });
      if (!existsSync(out)) throw err; // another Dracosh made it first (Windows won't replace a file in use)
    }
    return out;
  } catch {
    if (part) rmSync(part, { force: true });
    return file; // no temp folder to write to: the sound at full volume beats no sound
  }
}
