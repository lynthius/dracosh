import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMANDS, commandsFor, matchCommands } from "../src/commands.js";
import { systemLanguage } from "../src/i18n.js";
import { formatInterval, normalizeSettings } from "../src/settings.js";

test("'/' lists every command and a prefix narrows the list", () => {
  assert.equal(matchCommands("/").length, COMMANDS.length);
  assert.deepEqual(matchCommands("/s").map((c) => c.name), ["/settings", "/stats"]);
  assert.deepEqual(matchCommands("/?").map((c) => c.name), ["/help"]); // alias
  assert.deepEqual(matchCommands("/pause 30m").map((c) => c.name), ["/pause"]); // arguments don't break matching
  assert.deepEqual(matchCommands("/PA").map((c) => c.name), ["/pause"]);
  assert.deepEqual(matchCommands("/nope"), []);
});

test("the menu only offers commands that make sense right now", () => {
  const names = (opts) => commandsFor(opts).map((c) => c.name);
  const common = ["/add", "/import", "/cards", "/decks", "/trash", "/settings", "/stats", "/badges", "/companion", "/missed", "/pause"];
  assert.deepEqual(names({ phase: "asking" }), ["/hint", ...common, "/help", "/quit"]);
  assert.deepEqual(names({ phase: "waiting" }), [...common, "/help", "/quit"]);
  assert.deepEqual(names({ phase: "waiting", canOverrule: true }), ["/correct", ...common, "/help", "/quit"]);
});

test("normalizeSettings falls back to defaults for invalid values", () => {
  const settings = normalizeSettings({ everyMs: "soon", sound: "yes", volume: 7, dailyGoal: 0 });
  assert.deepEqual(settings, { everyMs: 600_000, rhythm: "minutes", sound: true, speak: false, volume: 0.5, dailyGoal: 20, tips: "sometimes", quiet: null, skipWeekends: true, deck: null, mix: null, homeLanguage: null, learningLanguage: null, ai: null, voice: null, theme: "auto", colors: "standard", look: "dragon", updateCheck: true, language: systemLanguage() });
  assert.equal(normalizeSettings({ everyMs: 300_000, sound: false, volume: 0.2, dailyGoal: 20 }).dailyGoal, 20);
  assert.equal(normalizeSettings({ rhythm: "session-10" }).rhythm, "session-10");
  assert.equal(normalizeSettings({ rhythm: "marathon" }).rhythm, "minutes");
});

test("the language is one Dracosh speaks, or the system's until one is picked", () => {
  assert.equal(normalizeSettings({ language: "pl" }).language, "pl");
  assert.equal(normalizeSettings({ language: "xx" }).language, systemLanguage());
  assert.equal(normalizeSettings({ language: "toString" }).language, systemLanguage());
});

test("the theme is auto, dark or light; anything else is auto", () => {
  assert.equal(normalizeSettings({ theme: "light" }).theme, "light");
  assert.equal(normalizeSettings({ theme: "dark" }).theme, "dark");
  assert.equal(normalizeSettings({ theme: "solarized" }).theme, "auto");
  assert.equal(normalizeSettings({}).theme, "auto");
});

test("colors are standard, colorblind-friendly or high contrast; anything else is standard", () => {
  assert.equal(normalizeSettings({ colors: "contrast" }).colors, "contrast");
  assert.equal(normalizeSettings({ colors: "colorblind" }).colors, "colorblind");
  assert.equal(normalizeSettings({ colors: "neon" }).colors, "standard");
  assert.equal(normalizeSettings({}).colors, "standard");
});

test("the look is the dragon's or compact; anything else is the dragon's", () => {
  assert.equal(normalizeSettings({ look: "compact" }).look, "compact");
  assert.equal(normalizeSettings({ look: "tiny" }).look, "dragon");
  assert.equal(normalizeSettings({}).look, "dragon");
});

test("tips setting: old booleans are migrated, unknown values fall back", () => {
  assert.equal(normalizeSettings({ tips: true }).tips, "always");
  assert.equal(normalizeSettings({ tips: false }).tips, "off");
  assert.equal(normalizeSettings({ tips: "sometimes" }).tips, "sometimes");
  assert.equal(normalizeSettings({ tips: "often" }).tips, "sometimes");
});

test("quiet hours are validated", () => {
  assert.deepEqual(normalizeSettings({ quiet: { from: 22, to: 8 } }).quiet, { from: 22, to: 8 });
  assert.equal(normalizeSettings({ quiet: { from: 25, to: 8 } }).quiet, null);
  assert.equal(normalizeSettings({ quiet: "night" }).quiet, null);
});

test("helpers", () => {
  assert.equal(formatInterval(300_000), "5 min");
  assert.equal(formatInterval(3_600_000), "1 h");
});

test("decks practised together are kept as all, or two or more names; the welcome's languages as codes", () => {
  assert.equal(normalizeSettings({ mix: "all" }).mix, "all");
  assert.deepEqual(normalizeSettings({ mix: ["German", "Spanish", 3, " "] }).mix, ["German", "Spanish"]);
  assert.equal(normalizeSettings({ mix: ["German"] }).mix, null, "one deck is just that deck");
  assert.equal(normalizeSettings({ mix: "some" }).mix, null);
  assert.deepEqual([normalizeSettings({ homeLanguage: "pl", learningLanguage: "und" }).homeLanguage, normalizeSettings({ learningLanguage: "und" }).learningLanguage], ["pl", "und"]);
  assert.equal(normalizeSettings({ homeLanguage: "Polish" }).homeLanguage, null);
});
