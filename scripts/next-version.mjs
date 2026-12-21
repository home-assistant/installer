// Picks the version of the next release from the existing version tags.
//
// Versions are semantic versions, MAJOR.MINOR.PATCH. The first stable release
// is 1.0.0, and the ones before it are prereleases of it: 1.0.0-beta.1,
// 1.0.0-beta.2, ... After that, each release is of the last stable version
// with the chosen part bumped (patch, minor or major), and a beta is a
// prerelease of it (1.1.0-beta.1). A release is never of a version below one
// that already has prereleases, so once 1.1.0 has a beta, a patch release is
// 1.1.0 too, and the betas lead up to it.
//
// Releases used to have an alpha channel too. No alpha is released anymore,
// but the alpha tags that exist still count: they sort before the betas, and
// a release's notes may start from one.
//
// The release run picks the bump from the pull requests merged since the last
// stable release (scripts/release-bump.mjs).
//
// Usage:
//   node scripts/next-version.mjs <beta|stable> [patch|minor|major]
//     Reads one tag per line on stdin and prints `version=`, `prerelease=`
//     and `previous=` lines for $GITHUB_OUTPUT. `previous` is the tag the
//     release notes start from, empty to let GitHub pick. The bump is patch
//     if not given.
//   node scripts/next-version.mjs last-stable
//     Reads one tag per line on stdin and prints the last stable version,
//     or nothing before the first stable release.

import fs from "node:fs";
import { fileURLToPath } from "node:url";

// The channels a release can be on
const CHANNELS = ["beta", "stable"];
// Every channel a version tag can have, in semver order
const PRECEDENCE = ["alpha", "beta", "stable"];
const BUMPS = ["major", "minor", "patch"];
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta)\.(\d+))?$/;

export function parse(tag) {
  const match = VERSION.exec(tag);
  if (!match) return null;
  const [, major, minor, patch, channel, number] = match;
  return {
    tag,
    core: [Number(major), Number(minor), Number(patch)],
    channel: channel ?? "stable",
    number: number === undefined ? 0 : Number(number),
  };
}

function compareCore(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

// Semver precedence for the versions `parse` accepts: a prerelease sorts
// before its stable version, alpha before beta.
export function compare(a, b) {
  const core = compareCore(a.core, b.core);
  if (core !== 0) return core;
  if (a.channel !== b.channel) {
    return PRECEDENCE.indexOf(a.channel) - PRECEDENCE.indexOf(b.channel);
  }
  return a.number - b.number;
}

function bumpCore([major, minor, patch], bump) {
  if (bump === "major") return [major + 1, 0, 0];
  if (bump === "minor") return [major, minor + 1, 0];
  return [major, minor, patch + 1];
}

// The version the next release is of: the last stable one bumped, or a
// higher one that already has prereleases.
function nextCore(versions, lastStable, bump) {
  const bumped = lastStable ? bumpCore(lastStable.core, bump) : [1, 0, 0];
  return versions
    .filter((v) => v.channel !== "stable")
    .map((v) => v.core)
    .reduce((max, core) => (compareCore(core, max) > 0 ? core : max), bumped);
}

function sortedVersions(tags) {
  return tags.map(parse).filter(Boolean).sort(compare);
}

function lastStableOf(versions) {
  return versions.filter((v) => v.channel === "stable").at(-1);
}

export function lastStable(tags) {
  return lastStableOf(sortedVersions(tags))?.tag ?? "";
}

export function nextVersion(channel, tags, bump = "patch") {
  if (!CHANNELS.includes(channel)) {
    throw new Error(
      `Unknown channel ${channel}, expected one of ${CHANNELS.join(", ")}`
    );
  }
  if (!BUMPS.includes(bump)) {
    throw new Error(
      `Unknown bump ${bump}, expected one of ${BUMPS.join(", ")}`
    );
  }
  const versions = sortedVersions(tags);
  const stable = lastStableOf(versions);
  const latest = versions.at(-1);
  const core = nextCore(versions, stable, bump);

  if (channel === "stable") {
    return {
      version: core.join("."),
      prerelease: false,
      // A stable release lists everything since the previous stable one,
      // including what its betas already had.
      previous: stable?.tag ?? "",
    };
  }

  const siblings = versions.filter((v) => compareCore(v.core, core) === 0);
  const numbers = siblings
    .filter((v) => v.channel === channel)
    .map((v) => v.number);
  const number = Math.max(0, ...numbers) + 1;
  return {
    version: `${core.join(".")}-${channel}.${number}`,
    prerelease: true,
    previous: latest?.tag ?? "",
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [channel, bump = "patch"] = process.argv.slice(2);
  const tags = fs.readFileSync(0, "utf8").split(/\r?\n/).filter(Boolean);
  try {
    if (channel === "last-stable") {
      console.log(lastStable(tags));
    } else {
      const { version, prerelease, previous } = nextVersion(
        channel,
        tags,
        bump
      );
      console.log(`version=${version}`);
      console.log(`prerelease=${prerelease}`);
      console.log(`previous=${previous}`);
    }
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
