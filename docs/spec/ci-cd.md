# CI/CD (GitHub Actions)

## Principles

- **Immutable releases**: Once a version is released, it cannot be changed
- **Signed artifacts**: Release binaries are signed where the platform has a
  signing scheme we've set up (macOS and Windows)
- **Reproducible builds**: Same commit = same output, apart from the
  translations (see [Translations](#translations))
- **Multi-platform**: Build and test on macOS, Windows, Linux

---

## Workflow: CI

Everything but the actions lockfile check runs in one workflow,
[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml); there is no
separate release workflow. It runs on every pull request, on every push to
`main`, daily on `main` for the audits alone, and by hand to make a release. The workflow file is the reference for
the jobs and their steps; in short:

- **Audit** jobs check `pnpm-lock.yaml` (`pnpm audit`) and `Cargo.lock`
  (`cargo audit`) for known vulnerabilities. On a pull request, `cargo audit`
  only runs when the pull request changes `Cargo.lock`.
- **zizmor** lints the workflow itself.
- **Actions lockfile**: every action the workflows use, also inside
  `.github/actions/` and inside other actions, is pinned to a commit in
  `.github/workflows/actions.lock`. A separate workflow,
  [`actions-lock.yml`](../../.github/workflows/actions-lock.yml), runs
  `gh actions-lock --verify` on every pull request. The workflows keep their
  SHA pins too. After changing a workflow or action, run
  `gh actions-lock --no-narrow`; without `--no-narrow`, it rewrites the SHA
  pins into tags. Renovate regenerates the lockfile when it updates an action.
- **Lint** jobs run ESLint, Prettier, the TypeScript type check, the
  localization catalog check, `cargo fmt`, `cargo shear` and Clippy (on all
  three platforms, since the disk code is split per OS).
- **Test** jobs run the frontend unit tests, the Playwright E2E tests in
  Chromium and WebKit (each split across three jobs), and the Rust tests on
  all three platforms. Frontend and Linux backend coverage go to Codecov.
  `test-windows-signing` runs the Windows signing script against a mock
  signer and compiles NSIS fixtures for its failure handling, without
  signing anything (see [Windows signing](../windows-signing.md#tests)).
- **Translations** uploads the English catalog to Lokalise and downloads the
  translations for the build jobs, on `main` only (see
  [Translations](#translations)).
- **Build** produces the installers for each platform and uploads each one as
  an unarchived workflow artifact. On pushes to `main` and in release runs,
  the macOS build is signed and notarized (see
  [Required Secrets](#required-secrets)). Release runs also build the
  updates the installer updates itself with, and sign them.
- **Sign** bundles and signs the Windows build on pushes to `main` and in
  release runs, and uploads the installer (see
  [Windows signing](../windows-signing.md)). The Windows build job only
  compiles then; pull request builds bundle unsigned in the build job, and
  so do release runs started with **Sign the Windows installer** unchecked
  (see [Releasing without signing](../windows-signing.md#releasing-without-signing)).

A new push to a pull request cancels the run for the push before it. Only
runs on `main` save the cargo and apt caches; pull requests restore them but
don't write their own, so they don't push `main`'s caches out of the 10 GB
GitHub keeps per repository. The macOS and Windows build jobs use no cargo
cache at all: on `main` their output is signed, so they compile everything
themselves and save nothing for pull requests to restore.

---

## Translations

The community translates `src/localization/en.json` in the installer's
[Lokalise](https://lokalise.com/) project, together with the live USB stick's
`crates/hai-live/locales/en.json`. On pushes to `main` and in release runs,
the `translations` job:

1. uploads both `en.json` files as one catalog, with their ICU placeholders
   and plurals kept as written, and deletes the keys they no longer have,
   unless `main` has moved on to a newer commit (so re-running an older run
   can't put back English that `main` has changed since). One file, because
   Lokalise's cleanup deletes every key an upload leaves out; the stick's keys
   all start with `live.`, so the two never overwrite each other;
2. downloads every verified translation, leaves out those whose English in
   Lokalise isn't this commit's (once `main` has changed it, as for a re-run
   of an older run), names each catalog after its language tag, with
   `zh-Hans` and `zh-Hant` for Lokalise's `zh_CN` and `zh_TW`, and puts
   the `live.*` keys in `crates/hai-live/locales/` instead;
3. runs `pnpm run localization:check` on them, which drops each message whose
   key `en.json` doesn't have, whose placeholders don't match the English, or
   that isn't valid ICU, with a warning on the run, so it shows the English
   until it's fixed in Lokalise, and removes languages with nothing
   translated. `pnpm run localization:check:live` does the same for the
   stick, and also drops a message with a character its console font lacks
   (so CJK and right-to-left scripts stay English there) and a language
   without `live.language_name`, which its language picker lists. Then
   `scripts/check-live-screens.mjs` runs hai-live's own catalog tests on
   what's left, and drops a language whose text doesn't fit a screen of the
   smallest console, 80x25;
4. names a language's only regional catalog left after the language: `pt` for
   `pt-BR` while it's the only Portuguese, so every Portuguese locale finds
   it, and `pt-BR` once `pt_PT` has usable translations too;
5. uploads both folders as the `translations` artifact, which each build job
   puts back in place before it builds the app and hai-live.

Pull requests don't run the job, so translators only see reviewed copy, and
their builds are English only. A build ships the translations Lokalise had
when it ran, so two runs of one commit can differ; each run's `translations`
artifact holds what it shipped.

The job fails, with an error naming what's missing, when the
`LOKALISE_PROJECT_ID` repository variable or the `LOKALISE_TOKEN` secret isn't
set. The build jobs and the release then don't run, so `main` is never built
or released English only by accident. To set it up:

- In the Lokalise project, make English (`en`) the base language and turn on
  the **Auto-toggle Unverified** automation. It marks a message's translations
  unverified when the English changes, and the download leaves those out, so
  translations of the old English don't ship with the new one.
- Add `LOKALISE_TOKEN` to the `release` environment (see
  [Required Secrets](#required-secrets)).
- Set the `LOKALISE_PROJECT_ID` repository variable to the project's ID.

A language whose Lokalise code isn't its canonical language tag once `_`
becomes `-`, like `tl` for `fil`, is dropped with a warning; give it a custom
ISO code in Lokalise.

---

## Releases

A release is made by running the CI workflow on `main` from the Actions tab
(**Run workflow**) and choosing a channel: `alpha`, `beta` or `stable`. The
run tests and builds everything like a push to `main`, and its `release` job
creates the GitHub release as a draft once every other job has passed. Nothing
is published automatically, so each release can be finished by hand (its
image added, its notes edited) before it goes out:

- **Alpha:** a draft prerelease, which anyone with write access may publish.
- **Beta:** a draft prerelease, which an admin publishes.
- **Stable:** a draft, which an admin publishes.

### Versions

The run picks the version itself (`scripts/next-version.mjs`) from the
existing version tags and the pull requests merged since the last stable
release. Versions are semantic versions, `MAJOR.MINOR.PATCH`:

- **The first stable release** is `1.0.0`, and the releases before it are
  prereleases of it: `1.0.0-alpha.1`, …, then `1.0.0-beta.1`, … (the earliest
  alphas were prereleases of `0.0.0`).
- **Each stable release after that** is the last one with one part bumped:
  after `1.2.3`, a patch release is `1.2.4`, a minor one `1.3.0` and a major
  one `2.0.0`. Which part is up to the pull requests (see
  [Change types](#change-types)).
- **Alphas and betas** are prereleases of the version a stable release would
  be: after `1.2.3`, with a new feature merged since, a beta is
  `1.3.0-beta.1`.

A release is never of a version lower than one that already has prereleases:
once `1.3.0` has a beta, a run that would only bump the patch continues it
(`1.3.0-beta.2`, then the stable `1.3.0`), while one with a breaking change
moves on to `2.0.0`. Prerelease numbers count up per channel. Once a version
has a beta, the run refuses to make an alpha of it, since that would sort
before the beta. Version tags have no `v` prefix.

The version only exists in the release run. The workspace `Cargo.toml` on
`main` stays at `0.0.0`, and each build job of a release run writes the
version there in its own checkout before building. Nothing is committed for a
release.

### Change types

The release run picks the bump from the labels of the pull requests merged
since the last stable release (`scripts/release-bump.mjs`):

| Label             | Template box               | Bump  |
| ----------------- | -------------------------- | ----- |
| `breaking-change` | Breaking change            | major |
| `new-feature`     | New feature                | minor |
| `bugfix`          | Bug fix                    | patch |
| `code-quality`    | Code quality (refactoring) | patch |
| `documentation`   | Documentation update       | patch |
| `dependencies`    | none (Renovate adds it)    | patch |

The largest bump among those pull requests wins. Anything else is a patch,
including a pull request without a label and a commit on `main` without a pull
request, so a breaking change or new feature has to be labelled before the
release. Contributors tick the matching box in the pull request template, and
a maintainer adds the label, since only people with triage access can. CI/CD
changes have no label of their own. The labels also group the release notes
(see [Release notes](#release-notes)).

The release run's `bump` input defaults to `auto`. Choosing `patch`, `minor`
or `major` there only counts if it's larger than what the pull requests call
for, so a release can be made a major one by hand but never smaller than its
changes. The run's summary names the bump and the pull requests that called
for it.

### A release run

A release run differs from a push to `main` in these ways:

- **Only from `main`, and only by the right people:** the `version` job fails
  if the run is on any other branch, or if a beta or stable run was started
  (or re-run) by anyone but an admin. Anyone with write access may release an
  alpha. The build and release jobs wait for the `version` job, so nothing is
  built if a check fails. Who may publish is limited separately, by the tag
  rulesets (see [Immutable Release Protections](#immutable-release-protections)).
- **No caches:** no job restores the pnpm, cargo, apt or Playwright cache, so
  the installers and the tests that gate them never depend on what another
  run wrote.
- **Version:** the `version` job picks the version once, and each build job
  writes it into `Cargo.toml` and checks that Cargo picked it up before it
  builds anything.
- **Updates:** each build job also builds the update for its platform (the
  macOS app as a `.app.tar.gz`, the NSIS installer, the `.deb`, the `.rpm`
  and the AppImage) and signs it with the update key from the `release`
  environment, so the Windows and Linux build jobs bind to that environment
  too. The Windows update is the signed installer, so `sign-windows` builds
  and signs it instead of the Windows build job. Other builds leave the
  updates out, as `tauri.conf.json` does.
- **Release job:** runs in every release run that isn't cancelled, and fails
  first thing, naming the jobs, unless every job it waits for passed,
  translations included, so a release is never skipped without an error or
  made English only. The one exception is `sign-windows`, which may be
  skipped when the run has Windows signing turned off. Then it downloads the
  installers the build jobs uploaded, writes `latest.json`
  (`scripts/updater-manifest.mjs`), which lists the update and signature of
  each platform for the installers' update check, creates a
  signed [SLSA build provenance](https://slsa.dev/provenance/) attestation for
  each installer with `actions/attest`, and creates the release with
  `gh release create`. There is no `SHA256SUMS` file: GitHub records the
  SHA-256 of every release asset itself, and the attestations cover both
  integrity and origin.

The release targets the commit the run built, and GitHub creates the tag on
that commit when the draft is published. Once it's out it is immutable, so
anything to add to a release goes into the draft first.

A draft has no tag until it's published. Until then, another
release run on the same channel picks the same version and replaces the draft
as a whole, notes and assets included, so re-running a failed release run is
safe. The release job refuses to touch a version that is already published or
tagged.

Alphas and betas are marked as prereleases.

### Release notes

Each release starts with a fixed note in the workflow (that SmartScreen may
still warn about the signed Windows installer while it builds up reputation,
or, with Windows signing turned off, that the Windows installer is unsigned),
followed by GitHub's
[generated release notes](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes):
the pull requests merged since the previous release, grouped by their change
type labels (breaking changes, new features, bug fixes, other changes,
documentation, dependencies) as configured in
[`.github/release.yml`](../../.github/release.yml). They start
from:

- for an alpha or beta, the latest version tag, whatever its channel;
- for a stable release, the previous stable release, so its notes include
  everything its alphas and betas had. The first stable release lets GitHub
  pick.

Edit the notes in a draft before publishing if needed. The title and notes of
a published release can still be edited; its files and tag can't.

### Assets

A release contains the following. GitHub would turn the spaces in the bundle
names into dots on upload, so the release job does that first, and
`latest.json` can name the files as they are.

| File | Platform |
|------|----------|
| `Home.Assistant.Installer_<version>_universal.dmg` | macOS, signed and notarized |
| `Home.Assistant.Installer_<version>_x64-setup.exe` | Windows (NSIS), signed |
| `Home.Assistant.Installer_<version>_amd64.deb` | Linux |
| `Home.Assistant.Installer-<version>-1.x86_64.rpm` | Linux |
| `Home.Assistant.Installer_<version>_amd64.AppImage` | Linux |
| `Home.Assistant.Installer.app.tar.gz` | macOS update: the signed, notarized app |
| `*.sig` | The update signature of the `.app.tar.gz`, `.exe`, `.deb`, `.rpm` and `.AppImage` |
| `latest.json` | The updates and their signatures, for the installers' update check |

Linux packages are not signed; the provenance attestation covers them. The
`.sig` files are the update key's signatures, which the installer checks
before it installs an update; they are not a signature an operating system
checks.

### Updates

The installer finds updates by listing the repository's tags through the
GitHub API (see [App Updates](backend.md#app-updates)), and a release only
gets its tag when it's published. So publishing a draft is also what offers it to the installers
already out there: alphas reach alphas, betas reach alphas and betas, and
stable releases reach everyone. Each update installs on top of the existing
installation.

---

## Verifying Downloads

GitHub shows the SHA-256 of every asset on the release page. To compare a
download against it (on macOS, `shasum -a 256` instead of `sha256sum`):

```bash
gh release view 2026.11.0 --repo home-assistant/installer --json assets \
  --jq '.assets[] | "\(.digest)  \(.name)"'
sha256sum Home.Assistant.Installer_2026.11.0_universal.dmg
```

Check that an installer was built by this repository's CI workflow on `main`,
with the [GitHub CLI](https://cli.github.com/):

```bash
gh attestation verify Home.Assistant.Installer_2026.11.0_universal.dmg \
  --repo home-assistant/installer \
  --signer-workflow home-assistant/installer/.github/workflows/ci.yml \
  --source-ref refs/heads/main
```

The output names the commit the installer was built from, which is the commit
the release's tag points to.

The attestation is signed with a short-lived Sigstore certificate tied to the
workflow run that built the installer, and recorded in the public Sigstore
transparency log, so there are no signing keys to manage or rotate.

---

## Immutable Release Protections

1. **Tag protection**: publishing a release creates its tag, so the tag
   rulesets decide who may publish which release:
   - "Version tags" covers every tag except alpha tags (`*-alpha.*`): only
     admins may create one, so only admins may publish a beta or stable
     release, and only admins may move or delete one.
   - "Alpha tags" covers `*-alpha.*`: anyone with write access may create
     one, so anyone with write access may publish an alpha, but nobody may
     move or delete one.

2. **Branch protection on main**:
   - Require PR reviews
   - Require status checks (all tests must pass)
   - No force pushes

3. **Release process**:
   - Releases are only made from `main`
   - Every release is created as a draft
   - Anyone with write access may start and publish an alpha
   - Betas and stable releases are started and published by admins
   - Immutable releases are enabled, so once a release is published, GitHub
     refuses any change to its assets or tag, including from the release job

4. **Checksums**: GitHub records the SHA-256 of every release asset and shows
   it on the release page and in the API.

5. **Provenance**: every installer has a signed build provenance attestation
   that ties it to the workflow run and the commit it was built from.

Anyone with write access can still run a changed copy of the workflow on
their own branch, so the checks inside the workflow only guard against
mistakes. What such a run can't do is enforced by GitHub instead: it gets no
Apple signing secrets (the `release` environment only allows `main`), it
can't publish a beta or stable release (the "Version tags" ruleset), and its
installers fail `gh attestation verify --source-ref refs/heads/main`.

Since anyone with write access may create alpha tags, they can also publish
an alpha release by hand, with any files attached. Its installers would have
no attestation from `main`, and nothing but an alpha can be released this
way.

---

## Required Secrets

The workflow uses no repository secrets.

Secrets of the protected `release` environment, which only `main` may deploy
to. The macOS build job and the `sign-windows` job bind to this environment
on pushes to `main` and in release runs; macOS signs and notarizes the app
and the DMG, `sign-windows` signs the Windows app and installer, and both
upload the result. Windows signing needs no credential, only the
`AZURE_CLIENT_ID` and `AZURE_TENANT_ID` secrets of the environment, which just
identify the app, and the OIDC token of `sign-windows`, the only job allowed
to request one (see
[Windows signing](../windows-signing.md)).
Pull request builds don't reference the environment and stay unsigned. The
`translations` job binds to it too, so only `main` can use the Lokalise
token.

| Secret | Description |
|--------|-------------|
| `LOKALISE_TOKEN` | Lokalise API token with read and write access to the installer's project (see [Translations](#translations)) |
| `APPLE_CERTIFICATE` | Base64-encoded .p12 export of the "Developer ID Application" certificate and its private key |
| `APPLE_CERTIFICATE_PASSWORD` | Password chosen when exporting the .p12 |
| `APPLE_SIGNING_IDENTITY` | Name of that certificate, e.g. `Developer ID Application: Open Home Foundation (TEAMID)`. Tauri refuses to sign if the imported certificate doesn't match it |
| `APPLE_API_ISSUER` | App Store Connect API issuer ID (a UUID) |
| `APPLE_API_KEY` | App Store Connect API key ID |
| `APPLE_API_PRIVATE_KEY` | Contents of the `AuthKey_<key id>.p8` file |
| `TAURI_SIGNING_PRIVATE_KEY` | The update key: contents of the private key file `tauri signer generate` writes |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The password of the update key |

The update key is a minisign key of its own, apart from the Apple
certificate. Its public key is `plugins.updater.pubkey` in
`tauri.conf.json`, and installers only install updates signed with it. Keep
a copy of the private key and its password outside GitHub: without them, no
installation out there can be updated again. Replacing the key takes a
release signed with the old key that carries the new public key. Release runs
bind every build job to the `release` environment, for the update key; the
build jobs check that both secrets are set before bundling, and Tauri refuses
a key that doesn't match the public key.

The App Store Connect API key only needs the Developer role; it is used for
notarization alone. The job compiles with `tauri build --no-bundle` and only
then runs `tauri bundle` with the `APPLE_*` variables, so no pnpm or cargo build
script ever has the credentials in its environment. Tauri reads the variables
itself: it imports the certificate into a temporary keychain, signs the app
with the hardened runtime, notarizes and staples it, and signs the DMG. The
workflow then notarizes and staples the DMG too, since Gatekeeper assesses the
disk image when a download is opened, and verifies both with `codesign`,
`stapler` and `spctl`: the app from inside the mounted DMG, and in release
runs the one inside the update.

---

## Release Process

1. Go to **Actions → CI → Run workflow**, keep the branch at `main`, choose the
   channel, leave the bump at `auto` unless the release should be a larger one
   than its pull requests call for, and run it. Leave **Sign the Windows installer** checked unless
   Windows signing is broken (see
   [Releasing without signing](../windows-signing.md#releasing-without-signing))
2. CI tests, builds and signs everything and creates the release as a draft;
   the run's summary names the version
3. Finish the draft: add the release image, review the notes and assets, and
   check that the macOS DMG opens without warnings
4. Publish it (creates the tag and makes the release immutable): anyone with
   write access for an alpha, an admin for a beta or stable release. From
   then on, installers on its channel or a less stable one offer it as an
   update

The workspace `Cargo.toml` is the only place the app version lives, and a
release run is the only thing that sets it:

- The crates inherit it via `version.workspace = true`.
- `tauri.conf.json` has no `version`, so Tauri uses the `hai-desktop` crate
  version for the bundles and the runtime `PackageInfo`.
- Rust code reads it with `env!("CARGO_PKG_VERSION")` (e.g. the HTTP
  User-Agent).
- Builds from anything but a release run, including local builds, report
  `0.0.0`.
- `package.json` is private and never published; its version stays at `0.0.0`.

---

## Distribution

Installers are distributed as assets of the
[GitHub releases](https://github.com/home-assistant/installer/releases) only:
a DMG for macOS, an NSIS installer for Windows, and `.deb`, `.rpm` and
AppImage for Linux. There are no store or package repository listings.
