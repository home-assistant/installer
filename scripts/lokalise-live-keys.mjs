// Tells translators in Lokalise what the live USB stick's console can show:
// each of its keys gets its character limit from limits.json, which the
// editor then holds a translation to, and a description. A task locks the
// keys in the languages the console font can't draw, so nobody translates
// what the stick never shows. CI runs this after it uploads the English,
// with the token, so it uses no packages.
//
// Usage: LOKALISE_PROJECT_ID=… LOKALISE_TOKEN=… node scripts/lokalise-live-keys.mjs

import fs from "node:fs";
import { fileURLToPath } from "node:url";

import { fontCharacters } from "./console-font.mjs";
import { catalogTag } from "./import-translations.mjs";

const CONSOLE =
  "Shown on the live USB stick's text console, whose font only has Latin, Greek and Cyrillic letters, and not the Vietnamese ones. In a language it can't show, the stick stays in English, and this is locked.";
const LANGUAGE_NAME =
  "The language's own name, like Deutsch. The live USB stick offers the language once this is translated.";

// What to change on the project's `keys` so that the stick's have their limit
// and description. Lokalise counts every form of a plural, where limits.json
// counts the longest, so a plural's limit is in its description.
export function keyUpdates(keys, english, limits) {
  const updates = [];
  for (const key of keys) {
    const name = key.key_name.web;
    if (!name.startsWith("live.") || !Object.hasOwn(limits, name)) continue;
    const plural = english[name].includes(", plural,");
    const wanted = {
      key_id: key.key_id,
      char_limit: plural ? 0 : limits[name],
      description: [
        name === "live.language_name" ? LANGUAGE_NAME : null,
        CONSOLE,
        plural
          ? `With its longest plural form, it can be ${limits[name]} characters long.`
          : null,
      ]
        .filter(Boolean)
        .join(" "),
    };
    if (
      key.char_limit !== wanted.char_limit ||
      key.description !== wanted.description
    )
      updates.push(wanted);
  }
  return updates;
}

const TASK = {
  title: "Live USB stick: can't be shown in this language",
  description:
    "The live USB stick's text console can't show this language, so the stick stays in English. Its messages are locked here: there is nothing to translate.",
};

// Of the project's language `codes`, those the stick never shows: the ones
// whose own name the console font can't draw, which is what
// check-live-translations.mjs goes by once the name is translated.
export function lockedLanguages(codes, characters) {
  return codes.filter((code) => {
    const tag = catalogTag(code);
    if (!tag) return false;
    const name = new Intl.DisplayNames([tag], { type: "language" }).of(tag);
    return [...name].some((c) => !characters.has(c));
  });
}

// What to do to the project's `tasks` so that one locks the stick's keys in
// `languages`: the tasks to delete, and the one to create. A task's keys
// can't be changed, and a key can only be in one open task.
export function taskChanges(tasks, keyIds, languages) {
  const sorted = (values) => [...values].sort().join();
  const ours = tasks.filter((task) => task.title === TASK.title);
  const wanted = keyIds.length > 0 && languages.length > 0;
  const current =
    wanted &&
    ours.length === 1 &&
    ours[0].do_lock_translations &&
    ours[0].status !== "completed" &&
    sorted(ours[0].languages.map((language) => language.language_iso)) ===
      sorted(languages) &&
    ours[0].languages.every(
      (language) => sorted(language.keys) === sorted(keyIds)
    );
  if (current) return { remove: [], create: null };
  return {
    remove: ours.map((task) => task.task_id),
    create: wanted
      ? {
          ...TASK,
          keys: keyIds,
          languages: languages.map((language_iso) => ({ language_iso })),
          task_type: "translation",
          do_lock_translations: true,
          // Nobody works on it: it stays open to keep the lock
          auto_close_items: false,
          auto_close_languages: false,
          auto_close_task: false,
        }
      : null,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (file) =>
    JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
  const project = `https://api.lokalise.com/api2/projects/${process.env.LOKALISE_PROJECT_ID}`;
  const request = async (path, options) => {
    const response = await fetch(`${project}/${path}`, {
      ...options,
      headers: {
        "X-Api-Token": process.env.LOKALISE_TOKEN,
        "Content-Type": "application/json",
      },
    });
    if (!response.ok)
      throw new Error(
        `Lokalise ${options?.method ?? "GET"} ${path}: ${response.status} ${await response.text()}`
      );
    return response.json();
  };
  const send = (method, path, body) =>
    request(path, { method, body: body && JSON.stringify(body) });

  const keys = [];
  for (let page = 1, full = true; full; page++) {
    const listed = await request(`keys?limit=500&page=${page}`);
    keys.push(...listed.keys);
    full = listed.keys.length === 500;
  }
  const updates = keyUpdates(
    keys,
    read("crates/hai-live/locales/en.json"),
    read("crates/hai-live/limits.json")
  );
  if (updates.length) {
    const updated = await send("PUT", "keys", { keys: updates });
    if (updated.errors?.length)
      throw new Error(`Lokalise: ${JSON.stringify(updated.errors)}`);
  }
  console.log(`Updated ${updates.length} of the stick's keys in Lokalise.`);

  const { languages } = await request("languages?limit=500");
  const locked = lockedLanguages(
    languages.map((language) => language.lang_iso),
    fontCharacters(
      fs.readFileSync(
        new URL("../crates/hai-live/fonts/ter-v16n.psf", import.meta.url)
      )
    )
  );
  const { tasks } = await request(
    `tasks?limit=500&filter_title=${encodeURIComponent(TASK.title)}`
  );
  const { remove, create } = taskChanges(
    tasks,
    keys
      .filter((key) => key.key_name.web.startsWith("live."))
      .map((key) => key.key_id),
    locked
  );
  for (const task of remove) await send("DELETE", `tasks/${task}`);
  if (create) await send("POST", "tasks", create);
  console.log(
    create
      ? `Locked the stick's keys in ${locked.join(", ")}.`
      : `The stick's keys stay locked in ${locked.length} languages.`
  );
}
