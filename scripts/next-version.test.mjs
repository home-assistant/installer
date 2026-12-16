import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { lastStable, nextVersion as next } from "./next-version.mjs";

test("the last stable version skips prereleases and sorts numerically", () => {
  assert.equal(lastStable(["0.0.0-alpha.1", "1.0.0-beta.2"]), "");
  assert.equal(
    lastStable(["1.10.0", "1.9.0", "1.11.0-beta.1", "v2.0.0"]),
    "1.10.0"
  );
});

test("the first alpha and beta are prereleases of 1.0.0", () => {
  assert.deepEqual(next("alpha", []), {
    version: "1.0.0-alpha.1",
    prerelease: true,
    previous: "",
  });
  assert.deepEqual(next("beta", ["1.0.0-alpha.2"]), {
    version: "1.0.0-beta.1",
    prerelease: true,
    previous: "1.0.0-alpha.2",
  });
});

test("after the alphas of 0.0.0, prereleases are of 1.0.0", () => {
  const tags = ["0.0.0-alpha.9", "0.0.0-alpha.10"];
  assert.deepEqual(next("beta", tags), {
    version: "1.0.0-beta.1",
    prerelease: true,
    previous: "0.0.0-alpha.10",
  });
  assert.equal(next("alpha", tags).version, "1.0.0-alpha.1");
});

test("prerelease numbers count up numerically, not as text", () => {
  const tags = Array.from({ length: 10 }, (_, i) => `1.0.0-alpha.${i + 1}`);
  assert.equal(next("alpha", tags).version, "1.0.0-alpha.11");
  assert.equal(next("alpha", tags).previous, "1.0.0-alpha.10");
  assert.equal(
    next("beta", ["1.0.0-beta.9", "1.0.0-beta.10"]).version,
    "1.0.0-beta.11"
  );
});

test("an alpha after a beta of the same version is refused", () => {
  assert.throws(
    () => next("alpha", ["1.0.0-alpha.3", "1.0.0-beta.1"]),
    /1\.0\.0 already has a beta/
  );
});

test("the first stable release is 1.0.0, whatever the bump", () => {
  const tags = ["0.0.0-alpha.4", "1.0.0-beta.2"];
  assert.deepEqual(next("stable", tags), {
    version: "1.0.0",
    prerelease: false,
    previous: "",
  });
  assert.equal(next("stable", tags, "minor").version, "1.0.0");
  assert.equal(next("stable", tags, "major").version, "1.0.0");
});

test("a stable release bumps the chosen part of the last one", () => {
  const tags = ["1.0.0-beta.2", "1.0.0", "1.2.3"];
  assert.deepEqual(next("stable", tags), {
    version: "1.2.4",
    prerelease: false,
    previous: "1.2.3",
  });
  assert.equal(next("stable", tags, "minor").version, "1.3.0");
  assert.equal(next("stable", tags, "major").version, "2.0.0");
});

test("parts count up numerically, not as text", () => {
  assert.equal(next("stable", ["1.9.9"]).version, "1.9.10");
  assert.equal(next("stable", ["1.9.9"], "minor").version, "1.10.0");
});

test("after a stable release, prereleases lead up to the bumped one", () => {
  const tags = ["1.0.0-beta.2", "1.0.0"];
  assert.deepEqual(next("beta", tags, "minor"), {
    version: "1.1.0-beta.1",
    prerelease: true,
    previous: "1.0.0",
  });
  assert.equal(next("alpha", tags).version, "1.0.1-alpha.1");
  assert.equal(next("alpha", tags, "major").version, "2.0.0-alpha.1");
});

test("a smaller bump continues the prereleases of a higher version", () => {
  const tags = ["1.0.0", "1.1.0-beta.1"];
  assert.deepEqual(next("beta", tags), {
    version: "1.1.0-beta.2",
    prerelease: true,
    previous: "1.1.0-beta.1",
  });
  assert.deepEqual(next("stable", tags), {
    version: "1.1.0",
    prerelease: false,
    previous: "1.0.0",
  });
  assert.throws(() => next("alpha", tags), /1\.1\.0 already has a beta/);
});

test("a larger bump moves on from the prereleases of a lower version", () => {
  const tags = ["1.0.0", "1.0.1-beta.3"];
  assert.deepEqual(next("alpha", tags, "minor"), {
    version: "1.1.0-alpha.1",
    prerelease: true,
    previous: "1.0.1-beta.3",
  });
  assert.equal(next("stable", tags, "major").version, "2.0.0");
});

test("a stable release lists the changes since the previous stable one", () => {
  const tags = ["1.0.0", "1.1.0-beta.1", "1.1.0-beta.2"];
  assert.deepEqual(next("stable", tags, "minor"), {
    version: "1.1.0",
    prerelease: false,
    previous: "1.0.0",
  });
});

test("tags that aren't versions are ignored", () => {
  assert.equal(
    next("alpha", ["v1.0.0", "latest", "1.0.0-rc.1", "1.0.0-alpha1"]).version,
    "1.0.0-alpha.1"
  );
});

test("an unknown bump is refused", () => {
  assert.throws(() => next("stable", ["1.0.0"], "build"), /Unknown bump/);
});

test("the command reads tags from stdin and prints GitHub outputs", () => {
  const script = fileURLToPath(new URL("./next-version.mjs", import.meta.url));
  const run = (args, input) =>
    spawnSync(process.execPath, [script, ...args], { input, encoding: "utf8" });

  const result = run(["beta"], "1.0.0-alpha.1\r\n1.0.0-beta.1\r\n");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stdout,
    "version=1.0.0-beta.2\nprerelease=true\nprevious=1.0.0-beta.1\n"
  );

  const minor = run(["stable", "minor"], "1.0.0\n");
  assert.equal(minor.status, 0, minor.stderr);
  assert.equal(
    minor.stdout,
    "version=1.1.0\nprerelease=false\nprevious=1.0.0\n"
  );

  const last = run(["last-stable"], "1.0.0\n1.1.0-beta.1\n");
  assert.equal(last.status, 0, last.stderr);
  assert.equal(last.stdout, "1.0.0\n");

  const refused = run(["nightly"], "");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /::error::Unknown channel nightly/);
});
