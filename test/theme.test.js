import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { applyTheme, PALETTES, setBackground, theme, themeName } from "../src/ui/kit.js";

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (rgb) =>
  rgb
    .map((v) => v / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
// the color a 256-color terminal (Terminal.app) shows instead, picked the way chalk picks it
function in256(rgb) {
  const [r, g, b] = rgb;
  if (r === g && g === b) {
    if (r < 8) return [0, 0, 0];
    if (r > 248) return [255, 255, 255];
    const v = 8 + Math.round(((r - 8) / 247) * 24) * 10;
    return [v, v, v];
  }
  const steps = [0, 95, 135, 175, 215, 255];
  return rgb.map((v) => steps[Math.round((v / 255) * 5)]);
}

const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

test("the light theme's words read on white: 4.5:1 or more, in 24-bit color and in 256", () => {
  for (const key of ["accent", "good", "bad", "warn", "text", "hint"]) {
    const rgb = channels(PALETTES.light[key]);
    assert.ok(contrast(rgb, WHITE) >= 4.5, `${key} ${PALETTES.light[key]}: ${contrast(rgb, WHITE).toFixed(2)}`);
    assert.ok(contrast(in256(rgb), WHITE) >= 4.5, `${key} in 256 colors: ${contrast(in256(rgb), WHITE).toFixed(2)}`);
  }
});

test("the dark theme's words read on black, and hints stay quieter than text in both", () => {
  for (const key of ["accent", "good", "bad", "warn", "text", "hint"]) assert.ok(contrast(channels(PALETTES.dark[key]), BLACK) >= 4.5, key);
  for (const [name, palette] of Object.entries(PALETTES)) {
    const ground = name === "light" ? WHITE : BLACK;
    assert.ok(contrast(channels(palette.hint), ground) < contrast(channels(palette.text), ground), name);
  }
});

test("both palettes name the same colors", () => {
  assert.deepEqual(Object.keys(PALETTES.light), Object.keys(PALETTES.dark));
});

test("auto follows the terminal's background, dark when it's unknown; a picked theme wins", () => {
  try {
    setBackground(null);
    assert.equal(themeName("auto"), "dark");
    setBackground("light");
    assert.equal(themeName("auto"), "light");
    assert.equal(themeName("dark"), "dark");
    assert.equal(applyTheme("auto"), "light");
    assert.equal(theme.text, PALETTES.light.text);
    applyTheme("dark");
    assert.deepEqual({ ...theme }, PALETTES.dark);
  } finally {
    setBackground(null);
    applyTheme("dark");
  }
});

// the dragon, the egg, the ring and the badge art keep their own colors; every other color is the theme's
const SPRITES = ["Mascot.js", "icons.js", "Hatch.js", "TheOne.js"];
test("screens write no colors of their own: they take them from the theme, so switching it repaints them", () => {
  const dir = new URL("../src/ui/", import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".js") && name !== "kit.js" && !SPRITES.includes(name))) {
    const colors = readFileSync(new URL(file, dir), "utf8").match(/"#[0-9a-f]{3,8}"/gi);
    assert.equal(colors, null, `${file}: ${colors}`);
  }
});

test("a badge's rank and the dragon's element, written as words, read on white too; on dark they stay as they are", async () => {
  const { readable } = await import("../src/ui/kit.js");
  const { badgeColor } = await import("../src/ui/icons.js");
  const { ELEMENT_COLOR } = await import("../src/ui/Mascot.js");
  const { RING } = await import("../src/ui/icons.js");
  const { BADGES } = await import("../src/progress.js");
  const colors = [...new Set([...BADGES.map((badge) => badgeColor(badge.id)), ...Object.values(ELEMENT_COLOR), RING.palette.G])];
  try {
    applyTheme("light");
    for (const color of colors) {
      const rgb = channels(readable(color));
      assert.ok(contrast(rgb, WHITE) >= 4.5 && contrast(in256(rgb), WHITE) >= 4.5, `${color} → ${readable(color)}`);
    }
    assert.equal(readable(ELEMENT_COLOR.water), readable(ELEMENT_COLOR.water), "the same color every time");
    applyTheme("dark");
    for (const color of colors) assert.equal(readable(color), color);
  } finally {
    applyTheme("dark");
  }
});

test("colorblind-friendly words read on their background, and good and bad aren't green and red", async () => {
  const { COLOR_MODES } = await import("../src/ui/kit.js");
  for (const [name, ground] of [["dark", BLACK], ["light", WHITE]]) {
    const palette = { ...PALETTES[name], ...COLOR_MODES.colorblind[name] };
    for (const key of ["accent", "good", "bad", "warn", "text", "hint"]) {
      const rgb = channels(palette[key]);
      assert.ok(contrast(rgb, ground) >= 4.5 && contrast(in256(rgb), ground) >= 4.5, `${name} ${key} ${palette[key]}`);
    }
    const [gr, gg, gb] = channels(palette.good);
    const [br, , bb] = channels(palette.bad);
    assert.ok(gb > gr && gb > gg, `${name} good is blue`);
    assert.ok(br > bb, `${name} bad is orange`);
  }
});

test("colorblind-friendly calendar tiles step in lightness, not only in hue", async () => {
  const { COLOR_MODES } = await import("../src/ui/kit.js");
  for (const name of ["dark", "light"]) {
    const palette = { ...PALETTES[name], ...COLOR_MODES.colorblind[name] };
    // from a goal day to a day with nothing: brighter to darker on dark, the other way on light
    for (const [depth, shown] of [["24-bit", (rgb) => rgb], ["256", in256]]) {
      const steps = ["good", "dayHalfway", "daySome", "dayNone"].map((key) => luminance(shown(channels(palette[key]))));
      if (name === "light") steps.reverse();
      for (let i = 1; i < steps.length; i++) assert.ok((steps[i - 1] + 0.05) / (steps[i] + 0.05) >= 1.25, `${name} ${depth} step ${i}: ${steps.map((v) => v.toFixed(3))}`);
    }
  }
});

test("high contrast words read at 7:1, and 4.5:1 after the step down to 256 colors; hints stay quieter than text", async () => {
  const { COLOR_MODES } = await import("../src/ui/kit.js");
  for (const [name, ground] of [["dark", BLACK], ["light", WHITE]]) {
    const palette = { ...PALETTES[name], ...COLOR_MODES.contrast[name] };
    for (const key of ["accent", "good", "bad", "warn", "text", "hint"]) {
      const rgb = channels(palette[key]);
      assert.ok(contrast(rgb, ground) >= 7, `${name} ${key} ${palette[key]}: ${contrast(rgb, ground).toFixed(2)}`);
      assert.ok(contrast(in256(rgb), ground) >= 4.5, `${name} ${key} in 256 colors`);
    }
    assert.ok(contrast(channels(palette.hint), ground) < contrast(channels(palette.text), ground), name);
  }
});

test("a color mode is laid over the theme and goes away when it's set back", async () => {
  const { COLOR_MODES, highContrast } = await import("../src/ui/kit.js");
  try {
    applyTheme("light", "colorblind");
    assert.equal(theme.good, COLOR_MODES.colorblind.light.good);
    assert.equal(theme.accent, PALETTES.light.accent);
    applyTheme("dark", "contrast");
    assert.equal(theme.text, COLOR_MODES.contrast.dark.text);
    assert.equal(highContrast(), true);
    applyTheme("dark", "nonsense");
    assert.deepEqual({ ...theme }, PALETTES.dark);
    assert.equal(highContrast(), false);
  } finally {
    applyTheme("dark");
  }
});

test("in high contrast, a badge's rank and the dragon's element read at 7:1 on either background", async () => {
  const { readable } = await import("../src/ui/kit.js");
  const { badgeColor } = await import("../src/ui/icons.js");
  const { ELEMENT_COLOR } = await import("../src/ui/Mascot.js");
  const { BADGES } = await import("../src/progress.js");
  const colors = [...new Set([...BADGES.map((badge) => badgeColor(badge.id)), ...Object.values(ELEMENT_COLOR)])];
  try {
    for (const [name, ground] of [["light", WHITE], ["dark", BLACK]]) {
      applyTheme(name, "contrast");
      for (const color of colors) {
        const rgb = channels(readable(color));
        assert.ok(contrast(rgb, ground) >= 7 && contrast(in256(rgb), ground) >= 4.5, `${name}: ${color} → ${readable(color)}`);
      }
    }
  } finally {
    applyTheme("dark");
  }
});
