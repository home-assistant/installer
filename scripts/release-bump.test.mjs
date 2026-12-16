import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { pickBump } from "./release-bump.mjs";

function commit(sha, ...pulls) {
  return {
    sha,
    pulls: pulls.map(([number, ...labels]) => ({ number, labels })),
  };
}

test("anything but a breaking change or new feature is a patch", () => {
  const commits = [
    commit("a1", [10, "bugfix"]),
    commit("b2", [11, "dependencies"]),
    commit("c3", [12, "code-quality", "documentation"]),
    commit("d4", [13]),
    commit("e5", [14, "rust", "platform: linux"]),
    commit("f6"),
  ];
  assert.deepEqual(pickBump(commits), {
    bump: "patch",
    reason: "no breaking changes or new features",
  });
  assert.equal(pickBump([]).bump, "patch");
});

test("the largest change picks the bump", () => {
  const feature = [
    commit("a1", [10, "bugfix"]),
    commit("b2", [11, "new-feature", "rust"]),
  ];
  assert.deepEqual(pickBump(feature), {
    bump: "minor",
    reason: "new features in #11",
  });

  const breaking = [
    ...feature,
    commit("c3", [13, "breaking-change"]),
    commit("d4", [12, "bugfix", "breaking-change"]),
  ];
  assert.deepEqual(pickBump(breaking), {
    bump: "major",
    reason: "breaking changes in #12, #13",
  });
});

test("a pull request counts once, however many commits it has", () => {
  const commits = [
    commit("a1", [10, "new-feature"]),
    commit("b2", [10, "new-feature"]),
  ];
  assert.equal(pickBump(commits).reason, "new features in #10");
});

test("a bump chosen by hand is used only if it's larger", () => {
  const feature = [commit("a1", [10, "new-feature"])];
  assert.deepEqual(pickBump(feature, "major"), {
    bump: "major",
    reason: "chosen by hand",
  });
  assert.deepEqual(pickBump(feature, "minor"), {
    bump: "minor",
    reason: "new features in #10",
  });
  assert.equal(pickBump(feature, "patch").bump, "minor");
  assert.equal(pickBump(feature, "auto").bump, "minor");
  assert.equal(pickBump([], "minor").reason, "chosen by hand");
});

test("an unknown bump is refused", () => {
  assert.throws(() => pickBump([], "build"), /Unknown bump build/);
});

test("the command reads commits from stdin and prints GitHub outputs", () => {
  const script = fileURLToPath(new URL("./release-bump.mjs", import.meta.url));
  const run = (args, input) =>
    spawnSync(process.execPath, [script, ...args], { input, encoding: "utf8" });

  const input =
    '{"sha":"a1","pulls":[{"number":10,"labels":["bugfix"]}]}\r\n' +
    '{"sha":"b2","pulls":[{"number":11,"labels":["new-feature"]}]}\n';
  const bump = run(["auto"], input);
  assert.equal(bump.status, 0, bump.stderr);
  assert.equal(bump.stdout, "bump=minor\nreason=new features in #11\n");

  const empty = run([], "");
  assert.equal(
    empty.stdout,
    "bump=patch\nreason=no breaking changes or new features\n"
  );

  const refused = run(["build"], "");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /::error::Unknown bump build/);
});
