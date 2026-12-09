import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, before, beforeEach, test } from "node:test";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
process.env.FORCE_COLOR = "0";
after(() => rmSync(process.env.DRACOSH_HOME, { recursive: true, force: true }));
const { default: React } = await import("react");
const { render } = await import("ink");
const { setLanguage } = await import("../src/i18n.js");
const { QuickAdd } = await import("../src/ui/QuickAdd.js");
const { addCard, createDeck, emptyLibrary } = await import("../src/library.js");
const { loadLibrary, saveLibrary } = await import("../src/store.js");
setLanguage("en");

// a model that answers `reply(system, prompt)`; every request is kept
let reply = () => JSON.stringify({ word: "el perro", translations: ["pies"], example: "Mis perros duermen." });
let asked = [];
let server;
let ai;
before(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { messages } = JSON.parse(body);
    asked.push({ system: messages[0].content, prompt: messages[1].content });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: reply(messages[0].content, messages[1].content) } }] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  ai = { provider: "ollama", model: "m", url: `http://127.0.0.1:${server.address().port}/v1` };
});
after(() => server.close());

beforeEach(async () => {
  asked = [];
  const lib = emptyLibrary();
  const spanish = createDeck(lib, { name: "Hiszpański", languages: { front: "es", back: "pl" } });
  spanish.learning = "es";
  addCard(lib, spanish.id, { front: "el gato", back: ["kot"] });
  const german = createDeck(lib, { name: "Deutsch", languages: { front: "de", back: "pl" } });
  german.learning = "de";
  await saveLibrary(lib);
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// waits until `check()` holds, or gives up after a while: a slow machine (Windows on CI) takes longer to draw
async function eventually(check, ms = 3_000) {
  for (const started = Date.now(); !check() && Date.now() - started < ms; ) await wait(25);
}
const plain = (text) => text.replace(/\x1b\[[\d;?]*[a-zA-Z]/g, "").replace(/\u00a0/g, " ");

// the screen in a fake 80×24 terminal; → { type, screen, result, done }
async function open(props = {}) {
  const stdout = Object.assign(new PassThrough(), { columns: 80, rows: 24, isTTY: true });
  let output = "";
  let tallest = 0;
  stdout.on("data", (chunk) => {
    const text = plain(String(chunk));
    if (!text.trim()) return;
    output = text;
    tallest = Math.max(tallest, text.trimEnd().split("\n").length);
  });
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {}, setEncoding() {} });
  let result = null;
  const app = render(React.createElement(QuickAdd, { settings: { ai, deck: "Hiszpański" }, onExit: (done) => (result = done), ...props }), { stdout, stdin, debug: true, patchConsole: false });
  // the first step is drawn (more than the deck line and the keys under it); a slow machine needs longer
  for (let tries = 0; tries < 60 && output.split("\n").filter((line) => line.trim()).length < 3; tries++) await wait(50);
  await wait(150);
  return {
    type: async (text, ms = 150) => (stdin.write(text), await wait(ms)),
    screen: () => output,
    sees: async (pattern, message) => (await eventually(() => pattern.test(output)), assert.match(output, pattern, message)),
    tallest: () => tallest,
    result: () => result,
    done: app.waitUntilExit(),
    close: () => app.unmount()
  };
}
const cards = async (name) => {
  const lib = await loadLibrary();
  return lib.cards.filter((card) => card.deckId === lib.decks.find((d) => d.name === name).id);
};

test("dracosh add perros: the deck and its direction on top, the card from AI under it, enter adds it", async () => {
  const add = await open({ text: "perros" });
  await add.sees(/Hiszpański ←\/→ · Spanish → Polish/);
  await add.sees(/✦ el perro = pies\n\s+Mis perros duermen\./);
  await add.sees(/enter add · e edit · s flip · ←\/→ deck · esc cancel/);
  await add.type("\r");
  await add.done;
  assert.equal(add.result().added[0].card.front, "el perro");
  const saved = await cards("Hiszpański");
  assert.deepEqual(saved.map((c) => [c.front, c.ai]), [["el gato", undefined], ["el perro", true]]);
  assert.ok(add.tallest() <= 23);
});

test("s asks again the other way round, ←/→ for another deck", async () => {
  const add = await open({ text: "stół" });
  await add.type("s", 250);
  await add.sees(/Polish → Spanish/);
  await eventually(() => /It is in Polish/.test(asked.at(-1).system));
  assert.match(asked.at(-1).system, /It is in Polish/);
  await add.type("\x1b[C", 250); // →
  await add.sees(/Deutsch ←\/→ · German → Polish/, "another deck starts the usual way round");
  await eventually(() => /learning German/.test(asked.at(-1).system));
  assert.match(asked.at(-1).system, /learning German/);
  add.close();
});

test("e edits the card first, and an edited card loses AI's mark", async () => {
  const add = await open({ text: "perro" });
  await add.type("e");
  await add.sees(/❯ el perro = pies \/\/ Mis perros duermen\./);
  await add.type("\x15"); // ctrl+u clears the field
  await add.type("el perro = pies; psiak");
  await add.type("\r", 300);
  await add.done;
  const saved = (await cards("Hiszpański")).at(-1);
  assert.deepEqual([saved.back, saved.ai], [["pies", "psiak"], undefined]);
});

test("without AI help it asks for the other side, and the card is put the deck's way round", async () => {
  const add = await open({ text: "perro", settings: { deck: "Hiszpański" } });
  await add.sees(/The other side of "perro"/, "straight to typing it");
  await add.type("pies // Mi perro duerme.");
  await add.type("\r", 300);
  await add.done;
  const saved = (await cards("Hiszpański")).at(-1);
  assert.deepEqual([saved.front, saved.back, saved.example], ["perro", ["pies"], "Mi perro duerme."]);
});

test("without a word, one after another until esc; a word already there says so", async () => {
  const add = await open();
  await add.sees(/A word, a short phrase or a card line to add/);
  await add.type("perro");
  await add.type("\r", 300);
  await add.sees(/✦ el perro = pies/);
  await add.type("\r", 300);
  await add.sees(/✓ el perro = pies/);
  await add.sees(/❯/, "the field is back for the next one");
  await wait(200); // keys typed before the new field listens are lost (a slow machine needs a moment)
  await add.type("el gato");
  await add.sees(/❯ el gato/);
  await add.type("\r", 300);
  await add.sees(/Already in Hiszpański: el gato = kot/);
  await add.sees(/enter next · /, "enter goes on to the next word");
  await add.type("\x1b", 100); // back to the field
  await add.type("\x1b", 300); // done
  await add.done;
  assert.deepEqual(add.result().added.map((o) => o.card.front), ["el perro"]);
});

test("esc on the card adds nothing", async () => {
  const add = await open({ text: "perro" });
  await add.type("\x1b", 300);
  await add.done;
  assert.deepEqual(add.result().added, []);
  assert.equal((await cards("Hiszpański")).length, 1);
});

test("a deck whose learning language is only a guess asks once and keeps the answer", async () => {
  const lib = await loadLibrary();
  const mixed = createDeck(lib, { name: "Mixed", languages: { front: "es", back: "en" } });
  addCard(lib, mixed.id, { front: "la casa", back: ["house"] });
  await saveLibrary(lib);
  const add = await open({ text: "perro", deck: "Mixed", settings: { ai } });
  await add.sees(/Which language are you learning in Mixed\?/);
  await wait(300); // a pick right as the list shows is ignored
  await add.type("1", 400);
  await add.sees(/Spanish → English/);
  assert.equal((await loadLibrary()).decks.find((d) => d.name === "Mixed").learning, "es");
  add.close();
});

test("s then a typed answer: the card is the other way round too", async () => {
  const add = await open({ text: "psy", settings: { deck: "Hiszpański" } });
  await add.type("\x1b"); // back to the card step, where s works
  await add.type("s", 250);
  await add.sees(/Polish → Spanish/);
  await add.type("\r");
  await add.type("los perros");
  await add.type("\r", 300);
  await add.done;
  const saved = (await cards("Hiszpański")).at(-1);
  assert.deepEqual([saved.front, saved.back], ["los perros", ["psy"]]);
});

test("coming back from editing doesn't ask AI again; a duplicate made in the edit is said", async () => {
  const add = await open({ text: "perro" });
  await eventually(() => asked.length > 0);
  assert.equal(asked.length, 1);
  await add.type("e");
  await add.type("\x1b"); // clears the field
  await add.type("\x1b", 250); // back
  assert.equal(asked.length, 1, "no second request");
  await add.type("e");
  await add.type("\x15");
  await add.type("el gato = kot");
  await add.type("\r", 300);
  await add.sees(/Already in Hiszpański: el gato = kot/);
  add.close();
});

test("a new deck that tells nothing yet uses the languages from the welcome, without asking", async () => {
  const lib = await loadLibrary();
  createDeck(lib, { name: "Nowa" });
  await saveLibrary(lib);
  const add = await open({ text: "perro", deck: "Nowa", settings: { ai, learningLanguage: "es", homeLanguage: "pl" } });
  await add.sees(/Spanish → Polish/);
  assert.doesNotMatch(add.screen(), /Which language/);
  await add.sees(/✦ el perro = pies/);
  add.close();
});
