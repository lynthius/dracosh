import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
after(() => rmSync(process.env.DRACOSH_HOME, { recursive: true, force: true }));
const { cleanText, describeOutcome, draftCard, hotkeyLines, quickAdd, readText, runQuickAdd, stableNode, waitingWords, waitsFor, WAITING_FILE } = await import("../src/quickadd.js");
const { saveKey } = await import("../src/ai.js");
const { t } = await import("../src/i18n.js");
const { addCard, createDeck, emptyLibrary } = await import("../src/library.js");
const { loadLibrary, saveLibrary } = await import("../src/store.js");
const { quickCardPrompt, readQuickCard } = await import("../src/assist.js");

// a model on a random local port that answers `reply(prompt)` and keeps what it was asked
async function model(reply) {
  const asked = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { messages } = JSON.parse(body);
    asked.push({ system: messages[0].content, prompt: messages[1].content });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: reply(messages[1].content) } }] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const ai = { provider: "ollama", model: "m", url: `http://127.0.0.1:${server.address().port}/v1` };
  return { ai, asked, close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))) };
}

const card = (word, translations, example = "") => JSON.stringify({ word, translations, example });

// a library with a tour, a Spanish deck (Spanish on the front, Polish on the back) and anything else asked for
async function library(...more) {
  const lib = emptyLibrary();
  createDeck(lib, { name: "Getting started", tour: true });
  const spanish = createDeck(lib, { name: "Hiszpański", languages: { front: "es", back: "pl" } });
  spanish.learning = "es"; // said in /decks, so no guess depends on the system's language
  addCard(lib, spanish.id, { front: "el gato", back: ["kot"] });
  for (const make of more) make(lib);
  await saveLibrary(lib);
  return lib;
}
const cardsIn = async (name) => {
  const lib = await loadLibrary();
  const deck = lib.decks.find((d) => d.name === name);
  return lib.cards.filter((c) => c.deckId === deck.id);
};

beforeEach(() => rmSync(WAITING_FILE, { force: true }));

test("a selection is cleaned of quotes, bullets and punctuation; a card line stays as it is", () => {
  assert.equal(cleanText("„Perro.”"), "Perro");
  assert.equal(cleanText("  - perros,\n"), "perros");
  assert.equal(cleanText("¿Qué tal?"), "Qué tal");
  assert.equal(cleanText("l'eau"), "l'eau");
  assert.deepEqual(readText("kot = cat // Mój kot śpi."), { kind: "line", text: "kot = cat // Mój kot śpi." });
  assert.equal(readText("Ella {{come}} pan.").kind, "line");
  assert.deepEqual(readText("se me olvidó"), { kind: "word", text: "se me olvidó" });
  assert.equal(readText("Ayer fuimos al cine con mis amigos del trabajo").kind, "sentence");
  assert.equal(readText(" \n ").kind, "empty");
  assert.deepEqual(readText("se me\nolvidó"), { kind: "word", text: "se me olvidó" }, "a phrase broken over two lines");
  assert.equal(readText("perro = pies\ngato = kot").kind, "lines", "several cards are an import");
  assert.equal(readText("我今天想去商店买一些东西").kind, "sentence", "a sentence without spaces");
  assert.equal(readText("猫").kind, "word");
});

test("the model's card is read from JSON, and nothing usable is null", () => {
  assert.deepEqual(readQuickCard('```json\n{"word": "el perro", "translations": ["pies", "psiak"], "example": "Mi perro duerme."}\n```'), { word: "el perro", translations: ["pies", "psiak"], example: "Mi perro duerme." });
  assert.deepEqual(readQuickCard('{"word": "ir", "translation": "iść"}'), { word: "ir", translations: ["iść"], example: "" });
  assert.equal(readQuickCard('{"word": "ir"}'), null);
  assert.equal(readQuickCard("I don't know"), null);
});

test("the prompt says which language the word is in, and asks for the dictionary form", () => {
  const { system, prompt } = quickCardPrompt({ text: "fueron", from: "es", learning: "es", home: "pl" });
  assert.match(system, /learning Spanish/);
  assert.match(system, /It is in Spanish\./);
  assert.match(system, /dictionary form/);
  assert.match(system, /usual Polish translation/);
  assert.match(prompt, /Picked up: fueron$/);
  const flipped = quickCardPrompt({ text: "pies", from: "pl", learning: "es", home: "pl" });
  assert.match(flipped.system, /It is in Polish\..*"word": its usual Spanish translation/);
});

test("a word gets its card from AI, in its dictionary form, the deck's way round", async () => {
  await library();
  const ai = await model(() => card("el perro", ["pies"], "Mis perros duermen."));
  try {
    const outcome = await quickAdd("perros,", { settings: { ai: ai.ai, deck: "Hiszpański" } });
    assert.equal(outcome.status, "added");
    assert.deepEqual([outcome.card.front, outcome.card.back, outcome.card.example, outcome.card.ai], ["el perro", ["pies"], "Mis perros duermen.", true]);
    assert.match(ai.asked[0].prompt, /Picked up: perros$/);
    assert.match(ai.asked[0].prompt, /"front":"el gato"/, "the deck's cards show the style");
    assert.equal(describeOutcome(outcome), "Added to Hiszpański: el perro = pies");
  } finally {
    await ai.close();
  }
});

test("in a deck that has the language you're learning on the back, the word goes on the back", async () => {
  await library((lib) => createDeck(lib, { name: "Polish to Spanish", languages: { front: "pl", back: "es" } }));
  const ai = await model(() => card("la mesa", ["stół", "blat"]));
  try {
    const outcome = await quickAdd("mesa", { deck: "Polish to Spanish", settings: { ai: ai.ai } });
    assert.deepEqual([outcome.card.front, outcome.card.back], ["stół", ["la mesa"]]);
  } finally {
    await ai.close();
  }
});

test("flipped, the text is taken as your own language", async () => {
  await library();
  const ai = await model(() => card("la mesa", ["stół"]));
  try {
    const draft = await draftCard("stół", { flip: true, settings: { ai: ai.ai, deck: "Hiszpański" } });
    assert.match(ai.asked[0].system, /It is in Polish/);
    assert.deepEqual([draft.fields.front, draft.fields.back], ["la mesa", ["stół"]]);
  } finally {
    await ai.close();
  }
});

test("a word already in the deck isn't added, found before asking AI or in the card AI wrote", async () => {
  await library();
  const ai = await model(() => card("el gato", ["kot"]));
  try {
    const known = await quickAdd("El gato", { settings: { ai: ai.ai, deck: "Hiszpański" } });
    assert.equal(known.status, "duplicate");
    assert.equal(ai.asked.length, 0, "no request for a word that's there");
    const written = await quickAdd("gato", { settings: { ai: ai.ai, deck: "Hiszpański" } });
    assert.equal(written.status, "duplicate");
    assert.equal(describeOutcome(written), "Already in Hiszpański: el gato = kot");
    assert.equal((await cardsIn("Hiszpański")).length, 1);
  } finally {
    await ai.close();
  }
});

test("a word is never lost: without AI help, or when AI fails, it waits, until a later add makes its card", async () => {
  await library();
  const none = await quickAdd("perro", { settings: { deck: "Hiszpański" } });
  assert.equal(none.status, "waiting");
  assert.equal(describeOutcome(none), "\"perro\" saved for Hiszpański: add its answer in /add");
  const gone = await model(() => "");
  await gone.close(); // nothing listens on its port any more
  const offline = await quickAdd("casa", { settings: { ai: gone.ai, deck: "Hiszpański" } });
  assert.equal(offline.status, "waiting");
  assert.equal(offline.error.code, "offlineLocal");
  assert.match(describeOutcome(offline), /^"casa" saved for Hiszpański: AI help couldn't write its card this time/);
  await quickAdd("perro", { settings: { deck: "Hiszpański" } }); // twice: still one
  assert.deepEqual((await waitingWords()).map((w) => w.text), ["perro", "casa"]);

  const ai = await model(() => card("el perro", ["pies"]));
  try {
    assert.equal((await quickAdd("perro", { settings: { ai: ai.ai, deck: "Hiszpański" } })).status, "added");
    assert.deepEqual((await waitingWords()).map((w) => w.text), ["casa"]);
  } finally {
    await ai.close();
  }
});

test("a whole card line goes in as it is, without AI", async () => {
  await library();
  const outcome = await quickAdd("la casa = dom // Mi casa es tu casa.", { settings: { deck: "Hiszpański" } });
  assert.deepEqual([outcome.card.front, outcome.card.back, outcome.card.example, outcome.card.ai], ["la casa", ["dom"], "Mi casa es tu casa.", undefined]);
});

test("a deck that isn't for a language gets the word as its front, the back from AI", async () => {
  await library((lib) => {
    const terms = createDeck(lib, { name: "Biology", languages: { front: "en", back: "en" } });
    addCard(lib, terms.id, { front: "cell", back: ["the smallest unit of life"] });
  });
  const ai = await model(() => '{"back": ["the process plants use to make food from light"], "example": ""}');
  try {
    const outcome = await quickAdd("photosynthesis", { deck: "Biology", settings: { ai: ai.ai } });
    assert.deepEqual([outcome.card.front, outcome.card.back], ["photosynthesis", ["the process plants use to make food from light"]]);
  } finally {
    await ai.close();
  }
});

test("the deck: --deck, else the one picked in /decks, else your first; never the tour", async () => {
  const lib = emptyLibrary();
  createDeck(lib, { name: "Getting started", tour: true });
  await saveLibrary(lib);
  await assert.rejects(quickAdd("perro = pies", { settings: { deck: "Getting started" } }), /no deck of your own yet/);
  await assert.rejects(quickAdd("perro = pies", { deck: "Getting started" }), /is the tour deck/);
  await library((more) => createDeck(more, { name: "Deutsch", languages: { front: "de", back: "pl" } }));
  await assert.rejects(quickAdd("perro = pies", { deck: "Italiano" }), /no deck called "Italiano"/);
  assert.equal((await quickAdd("der Hund = pies", { settings: { deck: "Deutsch" } })).deck, "Deutsch");
  assert.equal((await quickAdd("el sol = słońce", { settings: { deck: "Getting started" } })).deck, "Hiszpański", "the tour picked: your first deck");
});

test("without a terminal the outcome is a notification too, and the exit code tells what happened", async (t) => {
  await library();
  t.after(() => (process.exitCode = 0));
  const notes = [];
  const quiet = { stdin: { isTTY: true }, stdout: { isTTY: false }, notify: async (text) => notes.push(text) };
  const log = t.mock.method(console, "log", () => {});
  await runQuickAdd(["la", "luna", "=", "księżyc"], {}, { deck: "Hiszpański" }, quiet);
  assert.equal(process.exitCode, 0);
  assert.deepEqual(notes, ["Added to Hiszpański: la luna = księżyc"]);
  await runQuickAdd(["la luna = księżyc"], {}, { deck: "Hiszpański" }, quiet);
  assert.equal(process.exitCode, 2, "nothing added");
  await runQuickAdd(["Ayer fuimos al cine con mis amigos del trabajo"], {}, { deck: "Hiszpański" }, quiet);
  assert.equal(process.exitCode, 2);
  assert.match(notes.at(-1), /more than a word/);
  await assert.rejects(runQuickAdd(["x = y"], { deck: "Nope" }, {}, quiet));
  assert.match(notes.at(-1), /no deck called "Nope"/, "an error shows too");
  log.mock.restore();
});

test("dracosh add reads standard input, prints the outcome and exits with its code", async () => {
  const home = mkdtempSync(join(tmpdir(), "dracosh-"));
  try {
    const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
    // SSH_TTY: a notification would go to the bell, so no real one shows while testing
    const env = { ...process.env, DRACOSH_HOME: home, LC_ALL: "", LC_MESSAGES: "", LANG: "en_US.UTF-8", SSH_TTY: "/dev/null", NO_UPDATE_NOTIFIER: "1" };
    const lib = emptyLibrary();
    createDeck(lib, { name: "Hiszpański", languages: { front: "es", back: "pl" } });
    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "library.json"), JSON.stringify(lib));
    const added = spawnSync(process.execPath, [cli, "add"], { env, input: "el agua = woda\n", encoding: "utf8" });
    assert.equal(added.stdout, "Added to Hiszpański: el agua = woda\n");
    assert.equal(added.status, 0);
    const waiting = spawnSync(process.execPath, [cli, "add", "agua", "fría"], { env, input: "", encoding: "utf8" });
    assert.equal(waiting.status, 2);
    assert.match(waiting.stdout, /^"agua fría" saved for Hiszpański/);
    assert.deepEqual(JSON.parse(readFileSync(join(home, "waiting.json"), "utf8")).words.map((w) => w.text), ["agua fría"]);
    assert.ok(readFileSync(join(home, "backups", (await import("node:fs")).readdirSync(join(home, "backups"))[0]), "utf8").includes('"daily"'), "the day's backup");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("with the word on the back, a front another card has is skipped for the next translation, or the word waits", async () => {
  await library((lib) => {
    const deck = createDeck(lib, { name: "Polish to Spanish", languages: { front: "pl", back: "es" } });
    addCard(lib, deck.id, { front: "stół", back: ["el escritorio"] });
    addCard(lib, deck.id, { front: "blat", back: ["la encimera"] });
  });
  const ai = await model(() => card("la mesa", ["stół", "stolik", "blat"]));
  try {
    const outcome = await quickAdd("mesa", { deck: "Polish to Spanish", settings: { ai: ai.ai } });
    assert.deepEqual([outcome.status, outcome.card.front, outcome.card.back], ["added", "stolik", ["la mesa"]]);
  } finally {
    await ai.close();
  }
  const taken = await model(() => card("el tablero", ["blat", "stół"]));
  try {
    const outcome = await quickAdd("tablero", { deck: "Polish to Spanish", settings: { ai: taken.ai } });
    assert.equal(outcome.status, "waiting", "every translation is taken: you finish it in /add");
    assert.match(describeOutcome(outcome), /AI help couldn't write its card this time/);
  } finally {
    await taken.close();
  }
});

test("a deck whose learning side is only a guess follows the language you said you're learning", async () => {
  await library((lib) => createDeck(lib, { name: "Mixed", languages: { front: "es", back: "en" } }));
  const ai = await model(() => card("el perro", ["dog"]));
  try {
    const draft = await draftCard("perros", { deck: "Mixed", settings: { ai: ai.ai, learningLanguage: "es", homeLanguage: "pl" } });
    assert.match(ai.asked[0].system, /learning Spanish.*It is in Spanish/);
    assert.deepEqual([draft.fields.front, draft.fields.back], ["el perro", ["dog"]]);
  } finally {
    await ai.close();
  }
});

test("a damaged list of waiting words is set aside, not written over", async () => {
  const { writeFileSync, readdirSync } = await import("node:fs");
  writeFileSync(WAITING_FILE, '{"words": [{"text": "gato", "deck": "Hiszpański"');
  await library();
  await quickAdd("perro", { settings: { deck: "Hiszpański" } });
  assert.deepEqual((await waitingWords()).map((w) => w.text), ["perro"]);
  assert.ok(readdirSync(process.env.DRACOSH_HOME).some((name) => name.startsWith("waiting.json.damaged-")));
});

test("a waiting word already in the deck by now leaves the list", async () => {
  await library();
  await quickAdd("la luna", { settings: { deck: "Hiszpański" } }); // no AI: it waits
  await quickAdd("el sol", { settings: { deck: "Hiszpański" } });
  await quickAdd("la luna = księżyc", { settings: { deck: "Hiszpański" } }); // added by hand meanwhile
  assert.deepEqual((await waitingWords()).map((w) => w.text), ["la luna", "el sol"]);
  assert.equal((await quickAdd("La luna", { settings: { deck: "Hiszpański" } })).status, "duplicate");
  assert.deepEqual((await waitingWords()).map((w) => w.text), ["el sol"]);
});

test("a deck where only your own language is told gets the one you're learning on its other side", async () => {
  await library((lib) => {
    const deck = createDeck(lib, { name: "Słówka", languages: { front: "pl", back: "und" } });
    addCard(lib, deck.id, { front: "żółw", back: ["tortuga"] });
  });
  const ai = await model(() => card("el perro", ["pies"]));
  try {
    const outcome = await quickAdd("perros", { deck: "Słówka", settings: { ai: ai.ai, learningLanguage: "es", homeLanguage: "pl" } });
    assert.match(ai.asked[0].system, /learning Spanish.*It is in Spanish/);
    assert.deepEqual([outcome.card.front, outcome.card.back], ["pies", ["el perro"]]);
  } finally {
    await ai.close();
  }
});

test("a card edited before it's kept loses AI's mark; kept as written, it has it", async () => {
  await library();
  const { keepDraft } = await import("../src/quickadd.js");
  const ai = await model(() => card("el perro", ["pies"], "Mi perro duerme."));
  try {
    const draft = await draftCard("perro", { settings: { ai: ai.ai, deck: "Hiszpański" } });
    assert.equal((await keepDraft(draft)).card.ai, true);
    const again = await draftCard("perra", { settings: { ai: ai.ai, deck: "Hiszpański" } });
    assert.equal(again.status, "duplicate");
    const other = await model(() => card("la perra", ["suka"]));
    try {
      const edited = await draftCard("perra", { settings: { ai: other.ai, deck: "Hiszpański" } });
      const kept = await keepDraft(edited, { fields: { ...edited.fields, back: ["suka", "psica"] } });
      assert.deepEqual([kept.card.back, kept.card.ai], [["suka", "psica"], undefined]);
    } finally {
      await other.close();
    }
  } finally {
    await ai.close();
  }
});

test("settings are read when the add runs, so a damaged file is told, not taken as no AI help", async (t) => {
  t.after(() => (process.exitCode = 0));
  const notes = [];
  const damaged = async () => {
    throw new Error("settings.json is damaged");
  };
  await assert.rejects(runQuickAdd(["perro"], {}, damaged, { stdin: { isTTY: true }, stdout: { isTTY: false }, notify: async (text) => notes.push(text) }), /damaged/);
  assert.deepEqual(notes, ["settings.json is damaged"]);
});

test("what AI writes that can't be a card makes the word wait: a number, an object, an answer starting with /", async () => {
  await library();
  for (const reply of ['{"word": 5, "translations": ["pięć"]}', '{"word": {"a": 1}, "translations": ["x"]}', card("/el agua", ["woda"]), "no idea"]) {
    const ai = await model(() => reply);
    try {
      const outcome = await quickAdd("agua", { settings: { ai: ai.ai, deck: "Hiszpański" } });
      assert.equal(outcome.status, "waiting", reply);
      assert.match(describeOutcome(outcome), /couldn't write its card/, "AI was asked: not the no-AI text");
    } finally {
      await ai.close();
    }
  }
  assert.deepEqual((await waitingWords()).map((w) => w.text), ["agua"]);
  await assert.rejects(quickAdd("/agua = woda", { settings: { deck: "Hiszpański" } }), /can't start with \//, "a line you wrote is told what's wrong");
});

test("a damaged library is told once, with the file", async () => {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(process.env.DRACOSH_HOME, "library.json"), "{bad");
  const err = await quickAdd("perro", {}).catch((error) => error);
  assert.equal(err.message.split("library.json").length, 2, err.message);
});

test("a library in the wrong shape isn't taken as the daily backup, and the word waits", async () => {
  const home = mkdtempSync(join(tmpdir(), "dracosh-"));
  try {
    const lib = emptyLibrary();
    const deck = createDeck(lib, { name: "Hiszpański", languages: { front: "es", back: "pl" } });
    lib.cards.push({ id: "c1", deckId: deck.id, front: "el gato", back: [] }); // parses, but no answer
    writeFileSync(join(home, "library.json"), JSON.stringify(lib));
    writeFileSync(join(home, "settings.json"), JSON.stringify({ deck: "Hiszpański" }));
    const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
    const env = { ...process.env, DRACOSH_HOME: home, LANG: "en_US.UTF-8", SSH_TTY: "/dev/null", NO_UPDATE_NOTIFIER: "1" }; // SSH: the bell, no notification
    const result = spawnSync(process.execPath, [cli, "add", "perro"], { env, encoding: "utf8", input: "" });
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /library\.json/);
    const backups = join(home, "backups");
    assert.deepEqual(existsSync(backups) ? readdirSync(backups).filter((name) => name.endsWith("-daily.json")) : [], [], "no daily backup of it");
    assert.deepEqual(JSON.parse(readFileSync(join(home, "waiting.json"), "utf8")).words.map((w) => [w.text, w.deck]), [["perro", "Hiszpański"]]);
    writeFileSync(join(home, "settings.json"), "{}");
    spawnSync(process.execPath, [cli, "add", "gato"], { env, encoding: "utf8", input: "" });
    spawnSync(process.execPath, [cli, "add", "pies = perro"], { env, encoding: "utf8", input: "" });
    const words = JSON.parse(readFileSync(join(home, "waiting.json"), "utf8")).words;
    assert.deepEqual(words.map((w) => [w.text, w.deck]), [["perro", "Hiszpański"], ["gato", ""]], "no deck known: it waits all the same; a card line you wrote isn't a word to finish");
    assert.ok(waitsFor(words[1], "Hiszpański") && waitsFor(words[0], "hiszpański"), "/add offers it in any deck, and the deck's name in any letter case");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("adds running at the same moment each keep their card, and words waiting each stay", async () => {
  const home = mkdtempSync(join(tmpdir(), "dracosh-"));
  try {
    const { writeFileSync } = await import("node:fs");
    const lib = emptyLibrary();
    createDeck(lib, { name: "Hiszpański", languages: { front: "es", back: "pl" } });
    writeFileSync(join(home, "library.json"), JSON.stringify(lib));
    const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
    const env = { ...process.env, DRACOSH_HOME: home, LANG: "en_US.UTF-8", SSH_TTY: "/dev/null", NO_UPDATE_NOTIFIER: "1" };
    const { spawn } = await import("node:child_process");
    const add = (text) => new Promise((resolve) => spawn(process.execPath, [cli, "add", text], { env, stdio: "ignore" }).on("exit", resolve));
    const words = ["uno", "dos", "tres", "cuatro", "cinco", "seis"];
    await Promise.all([...words.map((w) => add(`${w} = ${w}`)), ...words.map((w) => add(`${w}s`))]);
    const saved = JSON.parse(readFileSync(join(home, "library.json"), "utf8"));
    assert.deepEqual(saved.cards.map((c) => c.front).sort(), [...words].sort());
    assert.deepEqual(JSON.parse(readFileSync(join(home, "waiting.json"), "utf8")).words.map((w) => w.text).sort(), words.map((w) => `${w}s`).sort());
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("dracosh add --hotkey: the line with full paths, quoted, and what would stop it from working", async () => {
  const lib = emptyLibrary();
  createDeck(lib, { name: `Mi "español" $HOME`, languages: { front: "es", back: "pl" } });
  await saveLibrary(lib);
  const at = { node: "/usr/local/bin/node", script: "/opt/it's/dracosh/src/cli.js", env: {} };
  const command = (lines) => lines[0].split("\n").find((line) => line.startsWith("     ")).trim(); // on a line of its own, to copy
  const mac = await hotkeyLines({ ...at, platform: "darwin", deck: `mi "español" $home`, settings: { ai: null } });
  assert.match(mac[0], /1\. Open the Shortcuts app[\s\S]*2\. [\s\S]*Use as Quick Action[\s\S]*5\. Select a word/);
  assert.equal(command(mac), String.raw`'/usr/local/bin/node' '/opt/it'\''s/dracosh/src/cli.js' add -y --deck='Mi "español" $HOME' || true`, "the deck's own name; no error from Shortcuts on top of Dracosh's notification");
  assert.match(mac.at(-1), /AI help is off/);
  await assert.rejects(hotkeyLines({ ...at, platform: "darwin", deck: "Nope", settings: {} }), /Nope/, "a deck that isn't there fails now");

  const linux = await hotkeyLines({ ...at, platform: "linux", env: { DRACOSH_HOME: "/tmp/d" }, settings: { ai: null } });
  assert.match(linux[0], /Install xclip/);
  assert.equal(command(linux), String.raw`sh -c 'xclip -o | DRACOSH_HOME='\''${resolve("/tmp/d")}'\'' '\''/usr/local/bin/node'\'' '\''/opt/it'\''\'\'''\''s/dracosh/src/cli.js'\'' add -y'`, "quoted once more for sh -c; a home of its own goes along");
  const wayland = await hotkeyLines({ ...at, platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" }, settings: { ai: null } });
  assert.match(command(wayland), /^sh -c 'wl-paste -p -n \| /);
  assert.deepEqual(await hotkeyLines({ ...at, platform: "win32", settings: {} }), [t("quickAdd.hotkey.windows")]);

  const npx = await hotkeyLines({ ...at, script: "/Users/a/.npm/_npx/1a2b/node_modules/dracosh/src/cli.js", platform: "darwin", settings: { ai: { provider: "ollama", model: "m" } } });
  assert.equal(npx.length, 5);
  assert.match(npx[2], /--hotkey --deck/, "one shortcut per deck, said when no deck is given");
  assert.ok(!mac.join("\n").includes("--hotkey --deck"));
  assert.match(npx.at(-1), /npm install -g dracosh/, "npx's cache can go away");

  const cloud = { ai: { provider: "openai", model: "m" } };
  assert.match((await hotkeyLines({ ...at, platform: "darwin", settings: cloud })).at(-1), /save your OpenAI key in Dracosh/, "a key only in the environment isn't seen");
  const custom = { ai: { provider: "custom", model: "m", url: "http://127.0.0.1:9/v1" } };
  assert.equal((await hotkeyLines({ ...at, platform: "darwin", settings: custom })).length, 3, "a server that needs no key");
  assert.equal((await hotkeyLines({ ...at, platform: "darwin", settings: custom, env: { DRACOSH_AI_KEY: "k" } })).length, 5, "its key only in the environment");
  await saveKey("openai", "sk-test");
  assert.equal((await hotkeyLines({ ...at, platform: "darwin", settings: cloud })).length, 3, "a saved key: nothing to add");
});

test("the node in the line is the one your PATH names, not the versioned file it links to", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "dracosh-node-"));
  try {
    mkdirSync(join(dir, "Cellar", "26.1", "bin"), { recursive: true });
    mkdirSync(join(dir, "bin"));
    const real = join(dir, "Cellar", "26.1", "bin", "node");
    writeFileSync(real, "");
    symlinkSync(real, join(dir, "bin", "node"));
    assert.equal(stableNode(real, ["/nowhere", join(dir, "bin")].join(":")), join(dir, "bin", "node"));
    assert.equal(stableNode(real, "/nowhere"), real, "not on PATH: the file itself");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dracosh -v is short for --version", () => {
  const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
  const print = (flag) => spawnSync(process.execPath, [cli, flag], { encoding: "utf8" }).stdout;
  assert.match(print("-v"), /^\d+\.\d+\.\d+\n$/);
  assert.equal(print("-v"), print("--version"));
});

test("a word that isn't in the language you're learning waits, and the outcome says why", async () => {
  await library();
  const ai = await model(() => '{"word": "", "reason": "language"}');
  try {
    const outcome = await quickAdd("wąsy", { settings: { ai: ai.ai, deck: "Hiszpański" } });
    assert.deepEqual([outcome.status, outcome.notLanguage], ["waiting", "es"]);
    assert.equal(describeOutcome(outcome), "\"wąsy\" doesn't look like Spanish: it's saved for Hiszpański, finish it in /add");
    assert.deepEqual((await waitingWords()).map((w) => w.text), ["wąsy"]);
    const flipped = await draftCard("perro", { flip: true, settings: { ai: ai.ai, deck: "Hiszpański" } });
    assert.equal(flipped.notLanguage, "pl");
  } finally {
    await ai.close();
  }
  assert.equal(readQuickCard('{"word": ""}'), null, "no card without a reason stays that");
});
