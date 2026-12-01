// Uploads every installer in BUNDLE_DIR as its own artifact, named after the
// file itself, unarchived so users download the installer directly instead
// of a zip. Fails if any expected bundle format is missing. A release run's
// updates and their signatures (SIGN_UPDATES) go up the same way.
//
// Called from actions/github-script by the build and sign-windows jobs of
// ci.yml, which pass in its `core` and `glob`.

import path from "node:path";
import { pathToFileURL } from "node:url";

const FORMATS = {
  Linux: ["deb/*.deb", "rpm/*.rpm", "appimage/*.AppImage"],
  macOS: ["dmg/*.dmg"],
  Windows: ["nsis/*.exe"],
};

// The updates and their signatures, which only release runs build, and the
// AppImage's .zsync file for AppImage managers like Gear Lever
const UPDATES = {
  Linux: [
    "deb/*.deb.sig",
    "rpm/*.rpm.sig",
    "appimage/*.AppImage.sig",
    "appimage/*.AppImage.zsync",
  ],
  macOS: ["macos/*.app.tar.gz", "macos/*.app.tar.gz.sig"],
  Windows: ["nsis/*.exe.sig"],
};

export default async function uploadInstallers({ core, glob }) {
  // @actions/artifact is ESM-only; import it from the project's locked node_modules
  const { default: artifact } = await import(
    pathToFileURL(
      path.join(
        process.env.GITHUB_WORKSPACE,
        "node_modules",
        "@actions",
        "artifact",
        "lib",
        "artifact.js"
      )
    ).href
  );

  const os = process.env.RUNNER_OS;
  const updates = process.env.SIGN_UPDATES === "true" ? UPDATES[os] : [];
  for (const format of [...FORMATS[os], ...updates]) {
    const files = await (
      await glob.create(`${process.env.BUNDLE_DIR}/${format}`)
    ).glob();
    if (files.length !== 1) {
      core.setFailed(
        `Expected exactly one installer for ${format}, found ${files.length}: ${files.join(", ")}`
      );
      return;
    }
    core.info(`Uploading ${path.basename(files[0])}`);
    await artifact.uploadArtifact(
      path.basename(files[0]),
      files,
      path.dirname(files[0]),
      { skipArchive: true }
    );
  }
}
