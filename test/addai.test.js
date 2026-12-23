import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, before, test } from "node:test";
import { eventually, held, seer, wait } from "./waiting.js";

process.env.DRACOSH_HOME = mkdtempSync(join(tmpdir(), "dracosh-"));
process.env.FORCE_COLOR = "0";
const { default: React } = await import("react");
const { render } = await import("ink");
const { setLanguage } = await import("../src/i18n.js");
const { AddCard } = await import("../src/ui/AddCard.js");
const { Welcome } = await import("../src/ui/Welcome.js");
setLanguage("en");

// a local model that suggests "dog" for anything, after `delay` ms
let server;
let url;
let requests = [];
let delay = 0;
let gates = {}; // { line number: held() }: the list waits there until the test lets it go on
let listLines = null; // what the next list streams (null: the usual three cards)
before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const asked = JSON.parse(body);
      requests.push(asked);
      if (asked.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        const lines = listLines ?? ["<think>hmm</think>", "1. spoon = łyżka // Podaj łyżkę.", "kot = cat", "fork = widelec", "That's all!"];
        const event = (line) => `data: ${JSON.stringify({ choices: [{ delta: { content: line + "\n" } }] })}\n\n`;
        return (async () => {
          for (const [i, line] of lines.entries()) {
            await gates[i];
            res.write(event(line));
          }
          res.end("data: [DONE]\n\n");
        })();
      }
      setTimeout(() => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: '{"back": ["dog"], "example": "Mój pies śpi."}' } }] }));
      }, delay);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}/v1`;
});
after(() => server.close());

const plain = (text) => text.replace(/\x1b\[[\d;?]*[a-zA-Z]/g, "");

// /add on one deck, with the library's actions faked; → { type, screen, saved, close }
async function openAdd({ more = {}, ...props } = {}) {
  const saved = [];
  const updated = [];
  const actions = {
    ownDecks: async () => [{ name: "Polish", cards: 1, directions: "forward" }],
    languagesOf: async () => ({ front: "pl", back: "en", learning: { lang: "pl", sure: true } }),
    cardsIn: async () => [{ id: "1", front: "kot", back: ["cat"], example: "", cloze: false }],
    existingCard: async () => null,
    updateCardIn: async (deck, id, fields) => (updated.push(fields), { card: { id, ...fields }, staleKeys: [] }),
    addCardTo: async (deck, fields) => (saved.push(fields), { card: { id: String(saved.length + 1), ...fields } }),
    existingDeck: async () => null,
    startDeck: async ({ name }) => ({ deck: { name, directions: "both" }, removed: [] }),
    addCardsTo: async (deck, list) => ({ added: list.map((fields) => (saved.push(fields), { id: String(saved.length + 1), ...fields })) }),
    ...more
  };
  const stdout = Object.assign(new PassThrough(), { columns: 80, rows: 30, isTTY: true });
  let output = "";
  stdout.on("data", (chunk) => plain(String(chunk)).trim() && (output = String(chunk)));
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {}, setEncoding() {} });
  const app = render(React.createElement(AddCard, { current: "Polish", into: "Polish", actions, ai: { provider: "ollama", model: "m", url }, onDone: () => {}, ...props }), { stdout, stdin, debug: true, patchConsole: false });
  await wait(100);
  return {
    type: async (text, ms = 60) => (stdin.write(text), await wait(ms)),
    screen: () => plain(output),
    sees: seer(() => plain(output)),
    // the first `count` cards, once they are saved
    savedAll: async (count) => (await eventually(() => saved.length >= count), saved),
    saved,
    updated,
    close: () => app.unmount()
  };
}

test("after the front and ' = ', the back shows dimmed; Tab takes it, then the example", async () => {
  requests = [];
  const add = await openAdd();
  await add.type("pies = ", 700);
  await add.sees(/pies = dog\s/);
  assert.doesNotMatch(add.screen(), /Mój pies/, "the example waits for its turn");
  await add.sees(/✦ suggestion from Ollama/);
  assert.equal(requests.length, 1);
  assert.match(requests[0].messages[1].content, /"front":"kot"/);
  assert.match(requests[0].messages[1].content, /Front: pies$/);
  await add.type("\t");
  await add.sees(/pies = dog \/\/ Mój pies śpi\./);
  await add.sees(/✦ example sentence from Ollama/);
  await add.type("\t");
  await add.type("\r", 100);
  assert.deepEqual((await add.savedAll(1)).map(({ front, back, example, ai }) => ({ front, back, example, ai })), [{ front: "pies", back: ["dog"], example: "Mój pies śpi.", ai: true }]);
  add.close();
});

test("typing something else makes the suggestion go, and Enter saves only what's typed", async () => {
  const add = await openAdd();
  await add.type("pies = ", 700);
  await add.sees(/pies = dog/);
  await add.type("d");
  await add.sees(/pies = dog/, "a typed letter that matches keeps it");
  await add.type("x");
  assert.doesNotMatch(add.screen(), /Mój pies/);
  await add.type("\r", 100);
  assert.deepEqual((await add.savedAll(1))[0].back, ["dx"]);
  assert.equal(add.saved[0].ai, false, "typed, not taken");
  add.close();
});

test("a front typed on before the pause asks once, for the last front only", async () => {
  requests = [];
  delay = 200;
  const add = await openAdd();
  await add.type("pi = ", 20);
  for (let i = 0; i < 3; i++) await add.type("\x7f", 20);
  await add.type("es = ", 900);
  await add.sees(/pies = dog/);
  assert.equal(requests.length, 1);
  assert.match(requests[0].messages[1].content, /Front: pies$/);
  delay = 0;
  add.close();
});

test("?topic asks for a list: nothing kept until kept, a card already in the deck marked, Enter adds the kept", async () => {
  requests = [];
  const add = await openAdd();
  await add.type("?kitchen words");
  await add.type("\r", 400);
  await add.sees(/3 suggestions/);
  assert.equal(requests[0].stream, true);
  assert.match(requests[0].messages[1].content, /Request: kitchen words$/);
  const screen = add.screen();
  assert.match(screen, /✦ Cards from AI · Polish/);
  assert.match(screen, /3 suggestions · 0 kept/);
  assert.match(screen, /○ spoon = łyżka/);
  assert.match(screen, /! kot = cat\s+already in the deck/);
  await add.type(" ");
  await add.type("\x1b[B");
  await add.type("\x1b[B");
  await add.type(" ");
  await add.sees(/3 suggestions · 2 kept/);
  await add.type("\r", 150);
  assert.deepEqual((await add.savedAll(2)).map((card) => card.front), ["spoon", "fork"]);
  assert.equal(add.saved[0].example, "Podaj łyżkę.");
  assert.ok(add.saved.every((card) => card.ai));
  add.close();
});

test("an AI list with nothing kept goes at once with Esc, its request back in the field; a keeps all and a again none", async () => {
  const add = await openAdd();
  await add.type("?kitchen");
  await add.type("\r", 400);
  await add.sees(/3 suggestions/);
  await add.type("a");
  await add.sees(/2 kept/);
  await add.type("a");
  await add.sees(/0 kept/);
  await add.type("\x1b", 120);
  await add.sees(/❯ \?kitchen/);
  assert.deepEqual(add.saved, []);
  add.close();
});

test("keys before the first card do nothing; Enter with nothing kept lets the list go on", async () => {
  gates = { 1: held(), 2: held() }; // the first card, and the rest
  const add = await openAdd();
  await add.type("?kitchen");
  await add.type("\r");
  await add.sees(/Ollama is writing…/);
  for (const key of ["\x1b[B", "e", " ", "\r"]) await add.type(key);
  await add.sees(/Ollama is writing…/, "nothing to keep, fix or add before the first card");
  gates[1].release();
  await add.sees(/spoon = łyżka/);
  await add.type("\r");
  await add.sees(/Nothing kept yet/);
  gates[2].release();
  await add.sees(/3 suggestions · 0 kept/, "the list was written to the end");
  await add.sees(/❯ ○ spoon = łyżka/, "the cursor is on the first card");
  gates = {};
  add.close();
});

test("a list asked for while fixing the last card adds new cards, the fixed one stays", async () => {
  const add = await openAdd();
  await add.type("pear = gruszka");
  await add.type("\r", 150);
  await add.savedAll(1);
  await add.type("\x1b[A", 100);
  await add.sees(/❯ pear = gruszka/);
  await add.type("\x15");
  await eventually(() => !/❯ pear/.test(add.screen()));
  await add.type("?kitchen");
  await add.sees(/❯ \?kitchen/);
  await add.type("\r", 400);
  await add.sees(/3 suggestions/);
  await add.type(" ");
  await add.sees(/1 kept/);
  await add.type("\r", 150);
  await add.savedAll(2);
  await add.type("apple = jabłko");
  await add.sees(/❯ apple = jabłko/);
  await add.type("\r", 150);
  assert.deepEqual((await add.savedAll(3)).map((card) => card.front), ["pear", "spoon", "apple"]);
  add.close();
});

test("a bare ? asks what to ask for, instead of starting a card", async () => {
  const add = await openAdd();
  await add.type("?");
  await add.type("\r", 100);
  await add.sees(/Type what to ask AI for/);
  await add.sees(/❯ \?/);
  add.close();
});

test("a list that came back empty gives the request back with Esc", async () => {
  listLines = ["Sorry, I can't help with that."];
  const add = await openAdd();
  await add.type("?kitchen");
  await add.type("\r", 400);
  await add.sees(/No cards came back/);
  await add.type("\x1b", 150);
  await add.sees(/❯ \?kitchen/);
  listLines = null;
  add.close();
});

test("a suggestion taken and then changed, or an AI card fixed in the list, isn't marked as AI's", async () => {
  const add = await openAdd();
  await add.type("pies = ", 700);
  await add.sees(/pies = dog/);
  await add.type("\t");
  await add.type("\x7f");
  await add.type("x");
  await add.type("\r", 150);
  await add.type("?kitchen");
  await add.type("\r", 400);
  await add.sees(/3 suggestions/);
  await add.type("e");
  await add.type("\x15");
  await add.type("spoon = łyżeczka");
  await add.type("\r", 150);
  await add.type("\r", 150);
  assert.deepEqual((await add.savedAll(2)).map(({ front, ai }) => ({ front, ai })), [{ front: "pies", ai: false }, { front: "spoon", ai: false }]);
  add.close();
});

test("a suggestion taken and then dropped with Esc doesn't mark the next card", async () => {
  const add = await openAdd();
  await add.type("pies = d", 700);
  await add.sees(/pies = dog/);
  await add.type("\t");
  await add.type("\x1b", 100);
  await add.type("frog = żaba");
  await add.type("\r", 150);
  assert.deepEqual((await add.savedAll(1)).map(({ front, ai }) => ({ front, ai })), [{ front: "frog", ai: false }]);
  add.close();
});

test("an AI card brought back with ↑ and saved unchanged keeps its mark", async () => {
  const add = await openAdd();
  await add.type("pies = ", 700);
  await add.sees(/pies = dog/);
  await add.type("\t");
  await add.type("\r", 150);
  assert.equal((await add.savedAll(1))[0].ai, true);
  await add.type("\x1b[A", 100);
  await add.type("\r", 150);
  await eventually(() => add.updated.length);
  assert.equal(add.updated[0].ai, true);
  add.close();
});

test("the welcome offers a first deck from AI, and it opens with the request in the field", async () => {
  const stdout = Object.assign(new PassThrough(), { columns: 80, rows: 30, isTTY: true });
  let output = "";
  stdout.on("data", (chunk) => plain(String(chunk)).trim() && (output = String(chunk)));
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {}, setEncoding() {} });
  const app = render(React.createElement(Welcome, { step: "start", settings: { language: "en", homeLanguage: "en", learningLanguage: "es" }, onStep: () => {}, onStart: () => {}, onPreviewLanguage: () => {} }), { stdout, stdin, debug: true, patchConsole: false });
  await wait(50);
  assert.match(plain(output), /2\. Let AI suggest my first deck/);
  app.unmount();

  const add = await openAdd({ startNew: true, current: null, into: null, suggest: { name: "Spanish", request: "30 everyday words: Spanish → English" } });
  await add.sees(/❯ Spanish/);
  await add.type("\r", 150);
  await add.sees(/❯ \?30 everyday words: Spanish → English/);
  assert.doesNotMatch(add.screen(), /then the back/i, "no hint for a lone front under a request");
  await add.sees(/Enter asks AI for its first words/);
  await add.sees(/enter\sask\sAI/);
  assert.doesNotMatch(add.screen(), /Paste/, "the ways to add a card make way for the request");
  add.close();
});

test("words dracosh add kept for later start in the field, with AI's suggestion; Esc keeps them, erasing one drops it", async () => {
  const left = [{ text: "pies", deck: "Polish" }, { text: "żaba", deck: "Polish" }, { text: "Hund", deck: "Deutsch" }];
  const done = [];
  const waiting = { list: async () => left.filter((word) => !done.includes(word)), done: async (word) => done.push(word) };
  const add = await openAdd({ waiting });
  await add.type("", 700);
  await add.sees(/❯ pies = dog/, "the word and AI's suggestion");
  await add.sees(/From dracosh add · esc for later, erase to drop · 1 more waiting/);
  await add.type("\t");
  await add.type("\r", 300);
  assert.deepEqual((await add.savedAll(1)).map((card) => card.front), ["pies"]);
  await eventually(() => done.length >= 1);
  assert.deepEqual(done.map((word) => word.text), ["pies"]);
  await add.type("", 500);
  await add.sees(/❯ żaba = /);
  assert.doesNotMatch(add.screen(), /more waiting/);
  for (const _ of "żaba = ") await add.type("\x7f", 20);
  await eventually(() => done.length >= 2);
  assert.deepEqual(done.map((word) => word.text), ["pies", "żaba"]);
  await add.sees(/"żaba" dropped from the waiting list/);
  add.close();

  done.length = 0;
  const later = await openAdd({ waiting, ai: null });
  await later.sees(/❯ pies = /);
  await later.type("\x1b", 300);
  assert.doesNotMatch(later.screen(), /From dracosh add/, "Esc: the field is free, and no other word lands in it");
  assert.deepEqual(done, [], "and none is lost");
  later.close();

  const half = await openAdd({ waiting, ai: null });
  await half.sees(/❯ pies = /);
  for (const _ of "ies = ") await half.type("\x7f", 20);
  await half.type("\x1b", 300);
  assert.deepEqual(done, [], "Esc keeps it, however little of it is left");
  half.close();
});

test("in a deck with the language you're learning on the back, a waiting word starts on the back", async () => {
  const left = [{ text: "perro", deck: "Polish" }, { text: "gato", deck: "Polish" }];
  const done = [];
  const waiting = { list: async () => left.filter((word) => !done.includes(word)), done: async (word) => done.push(word) };
  const languagesOf = async () => ({ front: "pl", back: "es", learning: { side: "back", lang: "es", sure: true } });
  const add = await openAdd({ waiting, ai: null, more: { languagesOf } });
  await add.type("", 300);
  await add.sees(/❯\s+= perro/, "the front comes first, before the word");
  await add.type("pies");
  await add.sees(/❯ pies = perro/);
  await add.type("\x15", 150); // cleared at once: kept for later, like with Esc
  assert.doesNotMatch(add.screen(), /gato/);
  assert.deepEqual(done, []);
  add.close();
});

test("a waiting word whose back is typed in a second step is the one taken off the list", async () => {
  const left = [{ text: "perro", deck: "Polish" }, { text: "gato", deck: "Polish" }];
  const done = [];
  const waiting = { list: async () => left.filter((word) => !done.includes(word)), done: async (word) => done.push(word) };
  const add = await openAdd({ waiting, ai: null });
  await add.type("", 300);
  await add.sees(/❯ perro = /);
  await add.type("\r", 200); // no back yet: it's asked next
  await add.type("x");
  await add.type("\x1b", 200); // the back cleared: the next waiting word stays out of it
  assert.doesNotMatch(add.screen(), /gato/);
  await add.type("dog");
  await add.type("\r", 300);
  assert.deepEqual((await add.savedAll(1)).map((card) => [card.front, card.back]), [["perro", ["dog"]]]);
  await eventually(() => done.length >= 1);
  assert.deepEqual(done.map((word) => word.text), ["perro"]);
  add.close();
});

test("a new deck asks once what it's for; Esc goes back to its name", async () => {
  const started = [];
  const add = await openAdd({ into: null, startNew: true, more: { startDeck: async (deck) => (started.push(deck), { deck: { name: deck.name, directions: "forward" }, removed: [] }) } });
  await add.type("Python");
  await add.type("\r");
  await add.sees(/What is "Python" for\?/);
  await add.type("\x1b", 150);
  await add.sees(/Python/);
  assert.equal(started.length, 0);
  await add.type("\r");
  await add.sees(/2\. Learning terms/);
  await wait(350); // a pick right after the list appears is ignored
  await add.type("2");
  await add.sees(/Your deck "Python" is ready/);
  assert.deepEqual(started, [{ name: "Python", kind: "terms" }]);
  add.close();
});
