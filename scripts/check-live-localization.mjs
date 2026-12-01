// Checks the live USB stick's translations (crates/hai-live/locales) like
// `cargo test -p hai-live` does, without building it. CI runs this on the
// catalogs it downloads from Lokalise, so a translation that would break the
// stick, or that its console can't draw, shows the English instead. Whether
// a screen fits needs hai-live itself: check-live-screens.mjs runs that.
//
// Usage: node scripts/check-live-localization.mjs [en.json]
//        LOCALIZATION_PRUNE=1 drops what doesn't fit, with a warning, instead
//        of failing.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { IntlMessageFormat } from "intl-messageformat";

const root = fileURLToPath(new URL("../", import.meta.url));
const catalogPath =
  process.argv[2] ?? path.join(root, "crates/hai-live/locales/en.json");
const fontPath = path.join(root, "crates/hai-live/fonts/ter-v16n.psf");
const prune = process.env.LOCALIZATION_PRUNE === "1";
const read = (filename) => JSON.parse(fs.readFileSync(filename, "utf8"));

// The element types of intl-messageformat's syntax tree that hai-live knows
const TYPE = { literal: 0, argument: 1, plural: 6, pound: 7 };

// The plural branches hai-live takes: CLDR's categories and exact numbers
const CATEGORIES = new Set(["zero", "one", "two", "few", "many", "other"]);

// The code points the console font has a glyph for, after hai-live's patch
// (src/console_font.rs): the logo's ▀ and ▄ take the glyphs of ⌠ and ⌡,
// with every code point those glyphs had. Both of its Terminus sizes cover
// the same ones.
const PATCHED = new Map([
  [0x2320, 0x2580],
  [0x2321, 0x2584],
]);

export function fontCodePoints(data) {
  let count, glyphBytes, start, entries;
  if (data[0] === 0x36 && data[1] === 0x04) {
    // PSF1: magic, mode, height. The mode says 256 or 512 glyphs.
    count = data[2] & 0x01 ? 512 : 256;
    glyphBytes = data[3];
    start = 4;
    const table = data.subarray(start + count * glyphBytes);
    const units = [];
    for (let index = 0; index + 1 < table.length; index += 2)
      units.push(table.readUInt16LE(index));
    entries = split(units, 0xffff).map(
      (entry) => split(entry, 0xfffe)[0] ?? []
    );
  } else if (data.readUInt32LE(0) === 0x864ab572) {
    // PSF2: magic, version, header size, flags, glyphs, bytes per glyph
    start = data.readUInt32LE(8);
    count = data.readUInt32LE(16);
    glyphBytes = data.readUInt32LE(20);
    const table = [...data.subarray(start + count * glyphBytes)];
    entries = split(table, 0xff).map((entry) =>
      [...Buffer.from(split(entry, 0xfe)[0] ?? []).toString("utf8")].map(
        (char) => char.codePointAt(0)
      )
    );
  } else {
    throw new Error("not a PSF font");
  }
  const glyphs = entries.slice(0, count).map((points) => {
    const replaced = points.find((point) => PATCHED.has(point));
    return replaced === undefined ? points : [PATCHED.get(replaced)];
  });
  return new Set(glyphs.flat());
}

function split(items, separator) {
  const parts = [[]];
  for (const item of items) {
    if (item === separator) parts.push([]);
    else parts.at(-1).push(item);
  }
  return parts;
}

// The placeholders of a message, with whether each is a plural. hai-live only
// formats {name} and {name, plural, ...} (src/i18n.rs), so anything else is
// broken there.
export function placeholders(message) {
  assert.equal(typeof message, "string", "messages must be plain text");
  // On the source: the syntax tree has an offset of 0 with or without one
  assert(
    !/,\s*(?:selectordinal\b|plural\s*,\s*offset\s*:)/.test(message),
    "ordinal plurals and plural offsets are more than the stick can show"
  );
  const ast = new IntlMessageFormat(message, "en", undefined, {
    ignoreTag: true,
  }).getAst();
  const found = new Map();
  function visit(elements) {
    for (const element of elements) {
      if (element.type === TYPE.literal || element.type === TYPE.pound)
        continue;
      assert(
        element.type === TYPE.argument || element.type === TYPE.plural,
        `{${element.value}} is neither plain nor a plural, which the stick can't show`
      );
      found.set(
        element.value,
        found.get(element.value) || element.type === TYPE.plural
      );

      if (element.options) {
        for (const selector of Object.keys(element.options))
          assert(
            CATEGORIES.has(selector) || /^=\d+$/.test(selector),
            `{${element.value}} has a branch "${selector}", which the stick doesn't know`
          );
        Object.values(element.options).forEach((option) => visit(option.value));
      }
    }
  }
  visit(ast);
  return found;
}

export function checkLiveCatalogs(catalogPath, { prune, covered }) {
  const english = read(catalogPath);
  const expected = new Map(
    Object.entries(english).map(([key, message]) => [
      key,
      placeholders(message),
    ])
  );
  const folder = path.dirname(catalogPath);
  // English keeps its name, so a translation can't take it
  const names = new Set([english["live.language_name"]]);

  const filenames = fs
    .readdirSync(folder)
    .filter(
      (filename) =>
        filename.endsWith(".json") && filename !== path.basename(catalogPath)
    )
    // By tag, so a language comes before its regions (nl before nl-BE) and
    // keeps its name when a region copied it
    .sort((a, b) =>
      path.basename(a, ".json").localeCompare(path.basename(b, ".json"))
    );
  let kept = 0;
  for (const filename of filenames) {
    const translationPath = path.join(folder, filename);
    const fail = (message) => {
      if (!prune) assert.fail(message);
      console.log(`::warning::Dropped ${message}`);
    };

    // The stick looks a catalog up by its canonical tag, like pt-BR
    const language = path.basename(filename, ".json");
    let tag;
    try {
      tag = new Intl.Locale(language).baseName;
    } catch {
      // Reported below
    }
    if (tag !== language) {
      fail(
        `${filename}: name a catalog after its language tag, like pt-BR.json`
      );
      fs.rmSync(translationPath);
      continue;
    }

    const translation = read(translationPath);
    let dropped = false;
    for (const [key, message] of Object.entries(translation)) {
      try {
        assert(expected.has(key), `unknown key ${key}`);
        // An export can list untranslated keys with empty text
        if (typeof message === "string" && !message.trim()) {
          if (prune) {
            delete translation[key];
            dropped = true;
          }
          continue;
        }
        let found;
        try {
          found = placeholders(message);
        } catch (error) {
          assert.fail(`${key}: ${error.message}`);
        }
        const source = expected.get(key);
        assert.deepEqual(
          [...found.keys()].sort(),
          [...source.keys()].sort(),
          `${key} placeholder mismatch`
        );
        // The code may pass text where the English keeps a placeholder plain
        for (const [name, plural] of found)
          assert(
            !plural || source.get(name),
            `${key} makes {${name}} a plural, which the English doesn't`
          );
        // A line break too: the screens lay out their own lines
        for (const char of message) {
          const code = char.codePointAt(0);
          assert(
            covered.has(code),
            `${key} uses ${JSON.stringify(char)} (U+${code
              .toString(16)
              .toUpperCase()
              .padStart(4, "0")}), which the console font lacks`
          );
        }
      } catch (error) {
        fail(`${filename}: ${error.message.split("\n")[0]}`);
        delete translation[key];
        dropped = true;
      }
    }

    // The language picker lists every catalog by its name in itself. Without
    // one, or with another language's, a language can't be told apart.
    const name = translation["live.language_name"];
    if (!name?.trim() || names.has(name)) {
      fail(
        name?.trim()
          ? `${filename}: another language is called ${name}`
          : `${filename}: needs live.language_name, its language's name in itself`
      );
      fs.rmSync(translationPath);
      continue;
    }

    // Only a name would offer a language in the picker whose screens are
    // all English
    if (Object.keys(translation).length === 1) {
      fail(`${filename}: translates nothing but its name`);
      fs.rmSync(translationPath);
      continue;
    }
    names.add(name);

    if (dropped)
      fs.writeFileSync(translationPath, JSON.stringify(translation, null, 2));
    kept++;
  }
  return { checked: filenames.length, kept };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const covered = fontCodePoints(fs.readFileSync(fontPath));
  const { checked, kept } = checkLiveCatalogs(catalogPath, { prune, covered });
  console.log(`Checked ${checked} live USB translations, kept ${kept}.`);
}
