// Copies the catalogs of a Lokalise export next to en.json, without the
// translations of English other than en.json's. The live USB stick's
// messages share the project, and go next to its own en.json. CI then runs
// check-localization.mjs and check-live-translations.mjs on them, and
// --regions names what they leave after a tag the app and the stick look up
// (src/localization/initialize.ts, crates/hai-live/src/i18n.rs).
//
// Usage: node scripts/import-translations.mjs <export folder> [catalog folder] [live folder]
//        node scripts/import-translations.mjs --regions [catalog folder]...

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// zh_CN and zh_TW after their script, the rest with - for _. English is
// null: the repository has its own.
export function catalogTag(code) {
  if (code === "en") return null;
  if (code === "zh_CN") return "zh-Hans";
  if (code === "zh_TW") return "zh-Hant";
  return code.replaceAll("_", "-");
}

// A language's only regional catalog, like pt-BR or es-419, after the
// language so every region finds it. Other Chinese regions keep theirs, so
// Simplified and Traditional don't mix. `tags` are the catalogs the check
// left, so a region it emptied doesn't keep another from its language.
export function catalogName(tag, tags) {
  const language = /^([a-z]+)-(?:[A-Z]{2}|\d{3})$/.exec(tag)?.[1];
  if (
    language &&
    language !== "zh" &&
    !tags.includes(language) &&
    tags.filter((other) => other.startsWith(`${language}-`)).length === 1
  )
    return language;
  return tag;
}

export function importTranslations(exportFolder, catalogFolder, liveFolder) {
  const read = (filename) => JSON.parse(fs.readFileSync(filename, "utf8"));
  const catalogs = new Map(
    fs
      .readdirSync(exportFolder)
      .filter((filename) => filename.endsWith(".json"))
      .map((filename) => [
        path.basename(filename, ".json"),
        read(path.join(exportFolder, filename)),
      ])
  );
  // Once main has moved on, like for a re-run of an older run, Lokalise has
  // newer English than this commit, and its translations mustn't ship next
  // to the old English. A key only one of them has is left to the checker.
  const english = {
    ...read(path.join(catalogFolder, "en.json")),
    ...read(path.join(liveFolder, "en.json")),
  };
  const lokalise = catalogs.get("en") ?? {};
  let stale = 0;
  for (const [code, catalog] of catalogs) {
    if (code === "en") continue;
    for (const key of Object.keys(catalog)) {
      if (
        Object.hasOwn(english, key) &&
        Object.hasOwn(lokalise, key) &&
        lokalise[key] !== english[key]
      ) {
        delete catalog[key];
        stale++;
      }
    }
  }
  if (stale)
    console.log(
      `::notice::Left out ${stale} translations whose English in Lokalise differs from this commit's`
    );
  for (const [code, catalog] of catalogs) {
    const tag = catalogTag(code);
    if (!tag) continue;
    // Only the stick's keys start with live.
    const live = Object.entries(catalog).filter(([key]) =>
      key.startsWith("live.")
    );
    for (const [key] of live) delete catalog[key];
    const write = (folder, messages) =>
      fs.writeFileSync(
        path.join(folder, `${tag}.json`),
        JSON.stringify(messages, null, 2)
      );
    write(catalogFolder, catalog);
    if (live.length) write(liveFolder, Object.fromEntries(live));
  }
}

export function nameRegions(catalogFolder) {
  // en stays among them, so a lone en-GB can't take en.json's name
  const tags = fs
    .readdirSync(catalogFolder)
    .filter((filename) => filename.endsWith(".json"))
    .map((filename) => path.basename(filename, ".json"));
  for (const tag of tags) {
    const name = catalogName(tag, tags);
    if (name !== tag)
      fs.renameSync(
        path.join(catalogFolder, `${tag}.json`),
        path.join(catalogFolder, `${name}.json`)
      );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const [first, ...folders] = process.argv.slice(2);
  const [
    catalogFolder = path.join(root, "src/localization"),
    liveFolder = path.join(root, "crates/hai-live/locales"),
  ] = folders;
  if (first === "--regions")
    for (const folder of folders.length ? folders : [catalogFolder, liveFolder])
      nameRegions(folder);
  else importTranslations(first, catalogFolder, liveFolder);
}
