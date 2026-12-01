// Leaves of the live USB stick's translations only what its console can
// show: CI runs this on the catalogs import-translations.mjs splits off a
// Lokalise export, before hai-live compiles them in. A message that doesn't
// fit is dropped with a warning on the run, so the stick shows the English
// until it's fixed in Lokalise. A language goes whole when the console font
// can't draw its name, which the stick's language picker lists.
//
// Usage: node scripts/check-live-translations.mjs [crates/hai-live folder]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { IntlMessageFormat } from "intl-messageformat";

import { fontCharacters } from "./console-font.mjs";

const LANGUAGE_NAME = "live.language_name";
// The parser's element types that hai-live's own parser (i18n.rs) reads
const [LITERAL, ARGUMENT, PLURAL, POUND] = [0, 1, 6, 7];
const count = (text) => [...text].length;

// What the stick does with `message`: its placeholders, which of them are
// plurals, and its length as limits.json counts it, with only the longest
// form of a plural. Throws for what hai-live can't format.
export function describe(message) {
  const ast = new IntlMessageFormat(message, "en", undefined, {
    ignoreTag: true,
    captureLocation: true,
  }).getAst();
  const names = new Set();
  const plurals = new Set();
  let length = count(message);
  const slice = ({ start, end }) => message.slice(start.offset, end.offset);
  function visit(elements) {
    for (const element of elements) {
      if (element.type === ARGUMENT) names.add(element.value);
      else if (element.type === PLURAL) {
        if (element.pluralType !== "cardinal" || element.offset)
          throw new Error("only plain plurals work on the stick");
        names.add(element.value);
        plurals.add(element.value);
        const forms = Object.entries(element.options).map(([form, option]) => {
          if (!/^(=\d+|zero|one|two|few|many|other)$/.test(form))
            throw new Error(`${form} is no plural form`);
          visit(option.value);
          // Without its braces
          return count(slice(option.location)) - 2;
        });
        length += Math.max(...forms) - count(slice(element.location));
      } else if (element.type !== LITERAL && element.type !== POUND)
        throw new Error("only {name} and plurals work on the stick");
    }
  }
  visit(ast);
  return { names: [...names].sort(), plurals, length };
}

// Why the stick can't show `message` for `key`, if it can't.
function problem(key, message, english, limits, characters) {
  if (!Object.hasOwn(english, key)) return "unknown key";
  let source, translation;
  try {
    source = describe(english[key]);
    translation = describe(message);
  } catch (error) {
    return error.message;
  }
  if (translation.names.join() !== source.names.join())
    return "placeholder mismatch";
  // The code may pass text for a placeholder the English keeps plain
  if ([...translation.plurals].some((name) => !source.plurals.has(name)))
    return "makes a plural of a placeholder the English keeps plain";
  const missing = [...message].find((c) => !characters.has(c));
  if (missing) return `the console font has no ${JSON.stringify(missing)}`;
  if (translation.length > limits[key])
    return `is ${translation.length} long, over the ${limits[key]} that fit`;
  return null;
}

export function checkLiveTranslations(folder) {
  const read = (filename) => JSON.parse(fs.readFileSync(filename, "utf8"));
  const locales = path.join(folder, "locales");
  const english = read(path.join(locales, "en.json"));
  const limits = read(path.join(folder, "limits.json"));
  const characters = fontCharacters(
    fs.readFileSync(path.join(folder, "fonts/ter-v16n.psf"))
  );
  for (const filename of fs.readdirSync(locales)) {
    if (!filename.endsWith(".json") || filename === "en.json") continue;
    const catalogPath = path.join(locales, filename);
    const language = path.basename(filename, ".json");
    let tag;
    try {
      tag = new Intl.Locale(language).baseName;
    } catch {
      // Dropped below
    }
    if (tag !== language) {
      // Like Lokalise's tl for fil: the stick would never look it up
      console.log(
        `::warning::Dropped the stick's ${filename}: not named after its language tag`
      );
      fs.rmSync(catalogPath);
      continue;
    }
    const catalog = read(catalogPath);
    const name = catalog[LANGUAGE_NAME] ?? "";
    // Said once per language: most of Lokalise's have another script
    if (!name.trim() || [...name].some((c) => !characters.has(c))) {
      console.log(
        `::notice::Left out the stick's ${filename}: ${
          name.trim()
            ? `the console font can't show "${name}"`
            : `${LANGUAGE_NAME} isn't translated`
        }`
      );
      fs.rmSync(catalogPath);
      continue;
    }
    for (const [key, message] of Object.entries(catalog)) {
      // An export can list untranslated keys with empty text
      const why = message.trim()
        ? problem(key, message, english, limits, characters)
        : null;
      if (why)
        console.log(
          `::warning::Dropped the stick's ${filename}: ${key} ${why}`
        );
      if (why || !message.trim()) delete catalog[key];
    }
    if (Object.hasOwn(catalog, LANGUAGE_NAME))
      fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2));
    else fs.rmSync(catalogPath);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  checkLiveTranslations(process.argv[2] ?? path.join(root, "crates/hai-live"));
}
