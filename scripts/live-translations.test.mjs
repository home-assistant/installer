import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

import { describe } from "./check-live-translations.mjs";
import { fontCharacters } from "./console-font.mjs";
import {
  keyUpdates,
  lockedLanguages,
  taskChanges,
} from "./lokalise-live-keys.mjs";

const read = (file) =>
  JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const english = read("crates/hai-live/locales/en.json");
const limits = read("crates/hai-live/limits.json");

test("a message is as long as hai-live's tests count it", () => {
  // The same as in crates/hai-live/src/ui.rs
  assert.equal(describe("Erase {disk}?").length, 13);
  const minutes =
    "About {minutes, plural, one {# minute} other {# minutes}} left";
  assert.equal(describe(minutes).length, "About # minutes left".length);
  for (const [key, message] of Object.entries(english))
    assert(describe(message).length <= limits[key], key);
});

test("the font has what console_font.rs loads", () => {
  const characters = fontCharacters(
    fs.readFileSync(
      new URL("../crates/hai-live/fonts/ter-v16n.psf", import.meta.url)
    )
  );
  for (const c of "Aß ёώ▀▄↑↓►█░") assert(characters.has(c), c);
  for (const c of "⌠⌡\nệ中") assert(!characters.has(c), c);
});

test("Lokalise gets the stick's limits and what its console shows", () => {
  const key = (key_id, name, rest) => ({
    key_id,
    key_name: { ios: name, android: name, web: name, other: name },
    description: "",
    char_limit: 0,
    ...rest,
  });
  const updates = keyUpdates(
    [
      key(1, "common.next"),
      key(2, "live.ui.keys.back"),
      key(3, "live.ui.progress.minutes_remaining"),
      key(4, "live.language_name"),
      // main has since added it
      key(5, "live.ui.new"),
    ],
    english,
    limits
  );
  assert.deepEqual(
    updates.map(({ key_id, char_limit }) => [key_id, char_limit]),
    [
      [2, limits["live.ui.keys.back"]],
      [3, 0],
      [4, limits["live.language_name"]],
    ]
  );
  const [back, minutes, name] = updates.map((update) => update.description);
  assert.match(back, /^Shown on the live USB stick's text console/);
  assert.match(minutes, / it can be \d+ characters long\.$/);
  assert.match(name, /^The language's own name/);
  // Nothing to do once Lokalise has them
  const done = updates.map((update, index) =>
    key(
      update.key_id,
      [
        "live.ui.keys.back",
        "live.ui.progress.minutes_remaining",
        "live.language_name",
      ][index],
      update
    )
  );
  assert.deepEqual(keyUpdates(done, english, limits), []);
});

test("the languages the font can't name are locked", () => {
  const characters = fontCharacters(
    fs.readFileSync(
      new URL("../crates/hai-live/fonts/ter-v16n.psf", import.meta.url)
    )
  );
  const codes = [
    "en",
    "de",
    "el",
    "sr",
    "pt_BR",
    "cy",
    "vi",
    "zh_CN",
    "ar",
    "ka",
  ];
  assert.deepEqual(lockedLanguages(codes, characters), [
    "vi",
    "zh_CN",
    "ar",
    "ka",
  ]);
});

test("one task locks the stick's keys, and is replaced when they change", () => {
  const { remove, create } = taskChanges([], [7, 8], ["vi", "ar"]);
  assert.deepEqual(remove, []);
  assert.deepEqual(create.keys, [7, 8]);
  assert.deepEqual(create.languages, [
    { language_iso: "vi" },
    { language_iso: "ar" },
  ]);
  assert.equal(create.do_lock_translations, true);

  const task = (task_id, keys, rest) => ({
    task_id,
    title: create.title,
    status: "in_progress",
    do_lock_translations: true,
    languages: ["ar", "vi"].map((language_iso) => ({ language_iso, keys })),
    ...rest,
  });
  const other = { ...task(1, [7, 8]), title: "Review Dutch" };
  assert.deepEqual(
    taskChanges([other, task(2, [8, 7])], [7, 8], ["vi", "ar"]),
    {
      remove: [],
      create: null,
    }
  );
  // A key was added, a language was added, or someone closed it
  for (const [tasks, keys, languages] of [
    [[task(2, [7, 8])], [7, 8, 9], ["vi", "ar"]],
    [[task(2, [7, 8])], [7, 8], ["vi", "ar", "ka"]],
    [[task(2, [7, 8], { status: "completed" })], [7, 8], ["vi", "ar"]],
    [
      [task(2, [7, 8]), task(3, [7, 8])],
      [7, 8],
      ["vi", "ar"],
    ],
  ]) {
    const changes = taskChanges([other, ...tasks], keys, languages);
    assert.deepEqual(
      changes.remove,
      tasks.map((task) => task.task_id)
    );
    assert.deepEqual(changes.create.keys, keys);
  }
  // Nothing left to lock
  assert.deepEqual(taskChanges([task(2, [7, 8])], [7, 8], []), {
    remove: [2],
    create: null,
  });
});
