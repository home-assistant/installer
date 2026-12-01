import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { catalogName, catalogTag } from "./import-translations.mjs";

test("catalogs are named after a tag the app looks up", () => {
  for (const [code, tag] of [
    ["en", null],
    ["de", "de"],
    ["zh_CN", "zh-Hans"],
    ["zh_TW", "zh-Hant"],
    ["pt_BR", "pt-BR"],
    ["es_419", "es-419"],
  ]) {
    assert.equal(catalogTag(code), tag, code);
  }
  for (const [tag, tags, name] of [
    ["de", ["de"], "de"],
    ["zh-Hans", ["zh-Hans", "zh-Hant"], "zh-Hans"],
    // Traditional Chinese for Hong Kong mustn't serve zh-Hans
    ["zh-HK", ["zh-HK"], "zh-HK"],
    // A language's only regional variant serves every region
    ["pt-BR", ["pt-BR"], "pt"],
    ["es-419", ["es-419"], "es"],
    ["pt-BR", ["pt-BR", "pt-PT"], "pt-BR"],
    ["de-AT", ["de", "de-AT"], "de-AT"],
    ["en-GB", ["en", "en-GB"], "en-GB"],
    ["sr-Latn", ["sr-Latn"], "sr-Latn"],
  ]) {
    assert.equal(catalogName(tag, tags), name, `${tag} among ${tags}`);
  }
});

const script = fileURLToPath(
  new URL("./import-translations.mjs", import.meta.url)
);

// Runs CI's steps on an export and returns the catalogs they leave next to
// `english` (the repository's by default), by filename, and the stick's as
// `live`. `check` also runs the pruning checks between the import and the
// naming.
function importExport(exported, english, { check = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hai-lokalise-"));
  try {
    const exportFolder = path.join(directory, "export");
    const catalogFolder = path.join(directory, "catalogs");
    // The stick's own English, limits and font
    const stick = path.join(directory, "hai-live");
    const liveFolder = path.join(stick, "locales");
    fs.mkdirSync(exportFolder);
    fs.mkdirSync(catalogFolder);
    for (const file of [
      "locales/en.json",
      "limits.json",
      "fonts/ter-v16n.psf",
    ]) {
      fs.mkdirSync(path.dirname(path.join(stick, file)), { recursive: true });
      fs.copyFileSync(
        fileURLToPath(new URL(`../crates/hai-live/${file}`, import.meta.url)),
        path.join(stick, file)
      );
    }
    for (const [code, catalog] of Object.entries(exported)) {
      fs.writeFileSync(
        path.join(exportFolder, `${code}.json`),
        JSON.stringify(catalog)
      );
    }
    const catalog = path.join(catalogFolder, "en.json");
    if (english) fs.writeFileSync(catalog, JSON.stringify(english));
    else
      fs.copyFileSync(
        fileURLToPath(new URL("../src/localization/en.json", import.meta.url)),
        catalog
      );
    const run = (args, env) => {
      const result = spawnSync(process.execPath, args, {
        encoding: "utf8",
        env: { ...process.env, ...env },
      });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    let stdout = run([script, exportFolder, catalogFolder, liveFolder]);
    if (check) {
      run(
        [
          fileURLToPath(new URL("./check-localization.mjs", import.meta.url)),
          catalog,
        ],
        { LOCALIZATION_PRUNE: "1" }
      );
      stdout += run([
        fileURLToPath(
          new URL("./check-live-translations.mjs", import.meta.url)
        ),
        stick,
      ]);
    }
    run([script, "--regions", catalogFolder, liveFolder]);
    const left = (folder) =>
      Object.fromEntries(
        fs
          .readdirSync(folder)
          .filter((filename) => filename !== "en.json")
          .map((filename) => [
            filename,
            JSON.parse(fs.readFileSync(path.join(folder, filename), "utf8")),
          ])
      );
    return { stdout, catalogs: left(catalogFolder), live: left(liveFolder) };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test("a language the check leaves nothing of doesn't count", () => {
  const { stdout, catalogs } = importExport(
    {
      pt_BR: { "common.next": "Próximo" },
      // Only a key en.json doesn't have
      pt_PT: { "common.gone": "Desaparecido" },
      de: {},
      de_AT: { "common.next": "Weiter" },
      zh_CN: { "common.next": "下一步" },
      // The repository's en.json keeps its name
      en_GB: { "common.next": "Next" },
    },
    undefined,
    { check: true }
  );
  assert.deepEqual(catalogs, {
    "de.json": { "common.next": "Weiter" },
    "en-GB.json": { "common.next": "Next" },
    "pt.json": { "common.next": "Próximo" },
    "zh-Hans.json": { "common.next": "下一步" },
  });
  assert.equal(stdout, "");
});

test("the live USB stick's messages go to its own catalogs", () => {
  const { catalogs, live } = importExport({
    de: { "common.next": "Weiter", "live.ui.keys.back": "zurück" },
    // Only the stick is translated: the check then removes the app's
    pt_BR: { "live.ui.keys.back": "voltar" },
    nl: { "common.next": "Volgende" },
  });
  assert.deepEqual(catalogs, {
    "de.json": { "common.next": "Weiter" },
    "nl.json": { "common.next": "Volgende" },
    "pt.json": {},
  });
  assert.deepEqual(live, {
    "de.json": { "live.ui.keys.back": "zurück" },
    "pt.json": { "live.ui.keys.back": "voltar" },
  });
});

test("the stick's translations of other English are left out", () => {
  const { stdout, live } = importExport({
    en: { "live.ui.keys.back": "return" },
    de: { "live.ui.keys.back": "zurück", "live.ui.keys.apply": "anwenden" },
  });
  assert.deepEqual(live, { "de.json": { "live.ui.keys.apply": "anwenden" } });
  assert.match(stdout, /::notice::Left out 1 translations/);
});

test("the stick only gets what its console can show", () => {
  const { stdout, live } = importExport(
    {
      de: {
        "live.language_name": "Deutsch",
        "live.ui.keys.back": "zurück",
        "live.ui.keys.apply": "",
        // Its limit is one row of the list
        "live.ui.actions.restart": "Neu starten ".repeat(8),
        "live.ui.confirm.os": "Es wird darauf geschrieben.",
        "live.ui.disks.hidden_devices": "{reason} ✓ {devices}",
        "live.ui.progress.hours_remaining": "{hours, number} h {minutes} min",
        "live.ui.gone": "Weg",
      },
      pl: {
        "live.language_name": "Polski",
        // More forms than the English, each within the limit
        "live.ui.progress.minutes_remaining":
          "Pozostało około {minutes, plural, one {# minuta} few {# minuty} many {# minut} other {# minuty}}",
      },
      // The console font has Latin, Greek and Cyrillic
      el: { "live.language_name": "Ελληνικά" },
      uk: { "live.language_name": "Українська" },
      zh_CN: { "live.language_name": "简体中文", "live.ui.keys.back": "返回" },
      vi: { "live.language_name": "Tiếng Việt" },
      // Listed by a name it doesn't have yet
      fr: { "live.ui.keys.back": "retour" },
    },
    undefined,
    { check: true }
  );
  assert.deepEqual(live, {
    "de.json": {
      "live.language_name": "Deutsch",
      "live.ui.keys.back": "zurück",
    },
    "el.json": { "live.language_name": "Ελληνικά" },
    "pl.json": {
      "live.language_name": "Polski",
      "live.ui.progress.minutes_remaining":
        "Pozostało około {minutes, plural, one {# minuta} few {# minuty} many {# minut} other {# minuty}}",
    },
    "uk.json": { "live.language_name": "Українська" },
  });
  const dropped = stdout.match(/^::warning::.*$/gm);
  assert.deepEqual(dropped, [
    "::warning::Dropped the stick's de.json: live.ui.actions.restart is 96 long, over the 41 that fit",
    "::warning::Dropped the stick's de.json: live.ui.confirm.os placeholder mismatch",
    '::warning::Dropped the stick\'s de.json: live.ui.disks.hidden_devices the console font has no "✓"',
    "::warning::Dropped the stick's de.json: live.ui.progress.hours_remaining only {name} and plurals work on the stick",
    "::warning::Dropped the stick's de.json: live.ui.gone unknown key",
  ]);
  assert.match(
    stdout,
    /::notice::Left out the stick's zh-Hans\.json: the console font can't show "简体中文"/
  );
  assert.match(stdout, /::notice::Left out the stick's vi\.json/);
  assert.match(
    stdout,
    /::notice::Left out the stick's fr\.json: live\.language_name isn't translated/
  );
});

test("translations of other English are left out", () => {
  // Since this commit, main has changed common.next, added common.new and
  // removed common.gone. Lokalise has only main's English.
  const { stdout, catalogs } = importExport(
    {
      en: {
        "common.next": "Continue",
        "common.back": "Back",
        "common.new": "New",
      },
      de: {
        "common.next": "Fortfahren",
        "common.back": "Zurück",
        "common.new": "Neu",
        "common.gone": "Weg",
      },
      pt_BR: { "common.back": "Voltar" },
      pt_PT: { "common.next": "Continuar" },
    },
    { "common.next": "Next", "common.back": "Back", "common.gone": "Gone" }
  );
  // Keys only one English has are the checker's to drop or keep
  assert.deepEqual(catalogs, {
    "de.json": {
      "common.back": "Zurück",
      "common.new": "Neu",
      "common.gone": "Weg",
    },
    "pt-BR.json": { "common.back": "Voltar" },
    "pt-PT.json": {},
  });
  assert.match(stdout, /::notice::Left out 2 translations/);
});
