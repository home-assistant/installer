import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { fontCodePoints, placeholders } from "./check-live-localization.mjs";
import { failingLanguage } from "./check-live-screens.mjs";

test("the font is the one hai-live patches", () => {
  const covered = fontCodePoints(
    fs.readFileSync(
      fileURLToPath(
        new URL("../crates/hai-live/fonts/ter-v16n.psf", import.meta.url)
      )
    )
  );
  // The logo's half blocks take the glyphs of ⌠ and ⌡
  assert(covered.has(0x2580) && covered.has(0x2584));
  assert(!covered.has(0x2320) && !covered.has(0x2321));
  for (const char of "AzéßĞșЖΩ ") assert(covered.has(char.codePointAt(0)));
  assert(!covered.has("日".codePointAt(0)));
});

test("a message is only what the stick can format", () => {
  assert.deepEqual(
    placeholders(
      "{os} on {count, plural, =0 {none} one {# disk} other {# disks}}"
    ),
    new Map([
      ["os", false],
      ["count", true],
    ])
  );
  for (const message of [
    "{n, selectordinal, one {#st} other {#th}}",
    "{n, plural, offset:1 other {#}}",
    // The syntax tree has the same offset of 0 as without one
    "{n,plural,offset: 0 other {#}}",
    "{size, number}",
    "{n, plural, lots {#} other {#}}",
  ])
    assert.throws(() => placeholders(message), undefined, message);
});

test("a failing screen test names its language", () => {
  const panic = (message) =>
    `---- ui::tests::x stdout ----\n\nthread 'ui::tests::x' panicked at crates/hai-live/src/ui.rs:875:21:\n${message}\nnote: …`;
  assert.equal(failingLanguage(panic("de: the text doesn't fit")), "de");
  assert.equal(failingLanguage(panic("pt-BR draws '日' (U+65E5)")), "pt-BR");
  assert.equal(
    failingLanguage(panic("sr-Latn.json: needs live.language_name")),
    "sr-Latn"
  );
  // Not a language: a bug for a person to look at
  assert.equal(failingLanguage(panic("assertion failed: x")), undefined);
  assert.equal(failingLanguage("error[E0425]: cannot find value"), undefined);
});
