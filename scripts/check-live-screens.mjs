// Runs hai-live's own tests of its catalogs on the translations CI downloaded
// into crates/hai-live/locales: every screen fits an 80 x 25 console, the
// console font draws every character, and each message fits the English and
// its language's plural forms. Only hai-live can tell whether a screen fits,
// so a language that fails one of them is dropped with a warning, and shows
// the English on the stick, instead of being cut off there.
//
// Usage: node scripts/check-live-screens.mjs

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const locales = path.join(root, "crates/hai-live/locales");

// The tests that read the catalogs, and nothing else
const TESTS = [
  "every_screen_fits_the_smallest_console",
  "the_console_font_has_every_glyph_the_screens_draw",
  "every_translation_fits_the_english",
  "every_plural_form_is_one_the_language_has",
];

// The language a failing test names first: "de: the text doesn't fit",
// "de draws '…'" or "de.json: …", right after the line that says where it
// panicked
export function failingLanguage(output) {
  return /panicked at [^\n]*\n([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)(?:\.json)?(?::| draws )/.exec(
    output
  )?.[1];
}

function runTests() {
  const result = spawnSync(
    "cargo",
    ["test", "--locked", "-p", "hai-live", "--", ...TESTS],
    { cwd: root, encoding: "utf8" }
  );
  if (result.error) throw result.error;
  return { passed: result.status === 0, output: result.stdout + result.stderr };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Each failure drops a language, so this ends once they're all gone
  for (;;) {
    const { passed, output } = runTests();
    if (passed) break;

    const language = failingLanguage(output);
    const catalog = path.join(locales, `${language}.json`);
    // Anything else is a bug in hai-live or its English, not a translation
    if (!language || language === "en" || !fs.existsSync(catalog)) {
      console.error(output);
      process.exit(1);
    }
    console.log(
      `::warning::Dropped ${language}.json for the live USB stick: ${
        output.split(/panicked at [^\n]*\n/)[1].split("\n")[0]
      }`
    );
    fs.rmSync(catalog);
  }
  console.log("Every live USB translation fits its screens.");
}
