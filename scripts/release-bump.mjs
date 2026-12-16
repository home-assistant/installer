// Picks the part of the version a release bumps from the labels of the pull
// requests merged since the last stable release: a breaking change bumps the
// major version, a new feature the minor one, and anything else, a pull
// request without labels included, the patch.
//
// Usage: node scripts/release-bump.mjs [auto|patch|minor|major] < commits
// Reads one JSON object per line on stdin, each a commit since the last
// stable release with the pull requests merged into main that it belongs to:
// {"sha": "...", "pulls": [{"number": 1, "labels": ["new-feature"]}]}.
// Prints `bump=` and `reason=` lines for $GITHUB_OUTPUT. A bump other than
// auto, the default, is used only if it's larger than the pull requests call
// for.

import fs from "node:fs";
import { fileURLToPath } from "node:url";

// The labels that bump more than the patch.
export const BUMP_LABELS = {
  "breaking-change": "major",
  "new-feature": "minor",
};

const BUMPS = ["patch", "minor", "major"];
const REASONS = { major: "breaking changes", minor: "new features" };

function larger(a, b) {
  return BUMPS.indexOf(a) >= BUMPS.indexOf(b) ? a : b;
}

function bumpOf(pull) {
  return pull.labels
    .filter((label) => Object.hasOwn(BUMP_LABELS, label))
    .map((label) => BUMP_LABELS[label])
    .reduce(larger, "patch");
}

export function pickBump(commits, override = "auto") {
  if (override !== "auto" && !BUMPS.includes(override)) {
    throw new Error(
      `Unknown bump ${override}, expected auto or one of ${BUMPS.join(", ")}`
    );
  }

  // A pull request counts once, however many commits it has.
  const pulls = new Map();
  for (const commit of commits) {
    for (const pull of commit.pulls) pulls.set(pull.number, pull);
  }

  let fromPulls = "patch";
  const numbers = { patch: [], minor: [], major: [] };
  for (const pull of [...pulls.values()].sort((a, b) => a.number - b.number)) {
    const bump = bumpOf(pull);
    numbers[bump].push(`#${pull.number}`);
    fromPulls = larger(fromPulls, bump);
  }

  if (override !== "auto" && larger(override, fromPulls) !== fromPulls) {
    return { bump: override, reason: "chosen by hand" };
  }
  if (fromPulls === "patch") {
    return { bump: "patch", reason: "no breaking changes or new features" };
  }
  return {
    bump: fromPulls,
    reason: `${REASONS[fromPulls]} in ${numbers[fromPulls].join(", ")}`,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [override = "auto"] = process.argv.slice(2);
  const commits = fs
    .readFileSync(0, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  try {
    const { bump, reason } = pickBump(commits, override);
    console.log(`bump=${bump}`);
    console.log(`reason=${reason}`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
