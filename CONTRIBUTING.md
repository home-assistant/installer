# Contributing to Home Assistant Installer

Thank you for your interest in contributing! This document provides guidelines
and instructions for contributing.

## Getting Started

### Prerequisites

- [mise](https://mise.jdx.dev/getting-started.html). `mise install` sets up
  Rust, Node.js and pnpm at the versions in `mise.toml`, the ones CI uses.
- Platform-specific [Tauri dependencies](https://tauri.app/start/prerequisites/):
  - macOS: the Xcode Command Line Tools (`xcode-select --install`)
  - Linux: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`
    on Debian and Ubuntu
  - Windows: the Microsoft C++ Build Tools and WebView2

To install the tools another way, use the versions in `mise.toml`.

### Setup

```bash
# Clone the repository
git clone https://github.com/home-assistant/installer.git
cd installer

# Install the tools and dependencies
mise install
pnpm install

# Start development server
pnpm tauri dev
```

### Running Tests

```bash
# Type-check source and tests
pnpm run typecheck

# All tests
pnpm test

# Unit tests only
pnpm run test:unit

# E2E tests
pnpm run test:e2e

# Rust tests
cargo test --workspace
```

### Windows Installer Identity

NSIS uses the product name and publisher for its installation identity. Keep
**Home Assistant Installer** and the identifier `io.home-assistant.installer`
stable; the publisher defaults from the identifier. Automatic migration from a
preview MSI to NSIS is not promised.

### Shared Wire Types

`src/api/types.ts` is generated from the Rust types in `hai-core`. After changing
an IPC request, response, or progress type, run `pnpm run generate:types` and commit
the output. Register new shared types in `types/bindings.rs`. The generator runs
only in tests and preserves serde names and nullable `Option` fields. JSON integer
fields remain TypeScript `number`, matching Tauri's existing wire representation
and precision limits. `ExpectedDevice` request fields also allow omission, as
accepted by serde; response fields with `None` are required nullable values.
CI checks the committed file without rewriting it. Handwritten command wrappers
remain in `src/api/commands.ts`; this does not generate command bindings.

## Development Guidelines

### Frontend Localization

Frontend-owned copy lives in `src/localization/en.json`, a flat keyed JSON
catalog with ICU MessageFormat placeholders and plurals. This is compatible
with Lokalise's JSON/ICU format; no translation service configuration is
required to develop locally. A translation is another catalog in the same
folder, named after its language tag (`de.json`, `pt-BR.json`); adding the
file ships it. Keys it leaves out or empty show the English, and so does a
message that fails to format. `pnpm run localization:check` rejects keys that
`en.json` lacks and placeholders that differ from the English.

Use `localize` for text and attributes, and `localizeContent` for sentences
containing code-owned Lit placeholders (for example, a link or emphasized
drive name). Catalog values must never contain HTML. Keep whole sentences
together and use ICU plurals instead of assembling English suffixes. Keys
are type-checked; `pnpm run localization:check` checks every call's placeholder
names, catalog syntax, and unused entries in CI. Call them where the text is
shown, in `render()` or a function it calls, never while a module loads: that
text would not follow the language, and the check rejects such a call.

Choose semantic keys for a specific UI meaning, not merely identical English
wording, and named placeholders such as `version` or `drive`. Storage pools
and virtual disks have separate keys even when both say "Storage". Name a key
after its role, like `title`, `subtitle`, `*_description`, `*_hint` or
`step_*`. A short descriptive key such as `room_for_add_ons_and_history` is
fine; a key that spells out a whole sentence is not, because it stops matching
the copy at the next edit, and renaming a key drops its translations. Name
placeholders after what they hold, never `value0`; a translator can't tell what
goes there.

A key lives under the namespace of the file that renders it, so
`views.sbc.success_view.*` for `src/views/sbc/success-view.ts`. In Lokalise,
that path is a translator's main hint where a string appears. A string shared
by several screens goes under `common.*`, grouped by where it appears, like
`common.install.*` for the progress of every flow or `common.vm.*` for UTM and
Proxmox. Only `backend.*` falls outside both, for the messages the Rust code
sends. `pnpm run localization:check` enforces both the namespace and the
placeholder names. No keys have been published to a translation service yet.

Startup reads the OS locale through Tauri's locale-only command permission before
loading component modules. A language tag in `HAI_LANGUAGE` takes its place, so
`HAI_LANGUAGE=de pnpm tauri dev` shows a translation without changing the OS.
Browser development uses `navigator.languages`.
The first preference with a catalog wins, matching its exact tag, then its
script (`zh-TW` loads `zh-Hant.json`), then its base language (`de-AT` loads
`de.json`); with none, the app uses the bundled `en`. The preferred tag
itself sets `lang`, `dir` and `Intl` formatting, so `en-IN` gets English text
with Indian number grouping. Invalid tags are skipped. A native lookup or
catalog load that fails or takes over a second also falls back, so locale
detection cannot leave an empty window. Once a translation ships, the welcome
screen also lists every catalog, each in its own language. A choice there
shows the running app in that language until it closes; nothing else changes
the language after startup.
The OS plugin also injects static platform/version/architecture/family/type,
executable-extension and line-ending metadata into the first-party webview;
these fields are not gated by command permissions. Other OS commands,
including hostname, are not permitted by this capability.

Use `formatNumber` or ICU number placeholders for displayed numbers, and
`Intl` units for sizes and durations, so each language gets its own unit labels. Byte
formatting uses decimal units (1000 bytes is 1 kB). IDs, version strings,
URLs, filenames, IPC names, state keys, and device names are data, not messages.

Backend errors carry a fixed `code`, and many also carry a `message_key` from
the catalog's `backend.*` entries. The frontend shows that message, or the
catalog text for the code from `src/utils/installer-error.ts`. A code that has
neither still shows the backend's English, so give every new code catalog
text. `image_too_large` is the exception the other way: it always builds its
own message from the sizes, even over a `message_key`. Never infer a code from
English error text. Copy added by other branches must be extracted when
those changes are integrated.

### Live USB Localization

`hai-live`, the installer on the live USB stick's console, has its own
catalogs in `crates/hai-live/locales/`, which its `build.rs` compiles in. They
follow the frontend's conventions above, with keys under `live.` and the
module that names them (`live.ui.*`, `live.drives.*`). They're translated in
the same Lokalise project as the frontend's, and the `live.` prefix keeps them
apart there; CI puts them back in `crates/hai-live/locales/` (see
[docs/spec/ci-cd.md](docs/spec/ci-cd.md#translations)). Messages support `{name}` and ICU plurals.
Adding a language is adding `<tag>.json` with at least `live.language_name`,
the language's name in itself, which the stick's language picker lists.
Keys it leaves out or empty show the English, and so does a message that
fails to format. The stick starts in the app's language when it was prepared,
or in English where no catalog matches. The console keeps the US keymap, so
the stick asks for arrows and Enter only, never typed text.

`cargo test -p hai-live` checks that the code and `en.json` name the same
keys, that every translation's placeholders match the English, that its
plurals use only forms its language has, and that every screen fits the
smallest console, 80x25, in every language. The console font has only 512
glyphs, so a language works only where that font has every character it
uses: Latin, Greek and Cyrillic, not CJK or right-to-left scripts. The font
coverage test in `crates/hai-live/src/console_font.rs` rejects a catalog
with a character the font lacks. `pnpm run localization:check:live` checks the
translations' keys, placeholders, characters and language names without
building hai-live, and CI uses it to drop what a Lokalise translation gets
wrong. Whether every screen fits takes hai-live itself, so CI then runs
`scripts/check-live-screens.mjs`, which runs those tests and drops a
language that fails them.

### Casita

Casita is drawn and animated in code, from `src/casita/`. To see every mood and try the hop and the celebration, run `pnpm run dev` and open `/dev/casita.html`.

### Code Style

- **Rust**: Follow `rustfmt` defaults, run `cargo fmt` before committing
- **TypeScript**: Follow ESLint config, run `pnpm run lint` before committing
- **Commits**: Say what changes, as described below

### Commit Message Format

Pull requests are squash-merged, so the pull request title becomes the commit on `main`. Write it as a short sentence in the imperative that says what changes, without a type prefix.

Examples:

- `Choose every live USB action with the arrow keys and Enter`
- `Refuse a UTM VM name that is already taken before the download`
- `Make every button a pill`

### Branch Naming

- `feat/description` - New features
- `fix/description` - Bug fixes
- `docs/description` - Documentation
- `refactor/description` - Code refactoring

### Pull Request Process

1. Fork the repository
2. Create a feature branch from `main`
3. Make your changes
4. Ensure all tests pass
5. Submit a pull request
6. The bot labels it `breaking-change`, `new-feature`, `bugfix`,
   `code-quality`, `documentation` or `ci`, from the boxes ticked under
   Type of Change; to change a label, edit the description. The next
   release's version is picked from these: a breaking change bumps the major
   version, a new feature the minor one, and anything else, a pull request
   without a label included, the patch

### Design Principles

When contributing UI changes, remember:

1. **Visual-first**: The UI should be understandable without reading text
2. **Use icons and images**: Every option should have a visual identity
3. **Follow HA branding**: Use Home Assistant colors and style
4. **Include Casita**: Use the mascot for personality in appropriate places

## Storage Capacity

Board entries in the bundled manifest define minimum and recommended nominal
drive capacities in decimal bytes. The initial policy is 16 GB minimum and
32 GB recommended: the [Home Assistant FAQ](https://www.home-assistant.io/faq/)
recommends 32 GB, while the
[ODROID guide](https://www.home-assistant.io/installation/odroid/) lists 16 GB
eMMC configurations.

Reported capacity may be up to 5% below the nominal capacity to account for
manufacturer-reserved space. For example, the 16 GB and 32 GB classes require
at least 15.2 GB and 30.4 GB reported capacity, respectively. Keep the frontend
classification and native minimum check consistent. This allowance never
applies to the separate exact-byte check that the extracted image fits the
drive. Display reported capacity using the shared decimal formatter; do not
substitute a nominal label or use display rounding to decide eligibility.

## Getting Help

- [Home Assistant Discord](https://discord.gg/home-assistant)
- [Community Forum](https://community.home-assistant.io/)

## License

By contributing, you agree that your contributions will be licensed under the
Apache 2.0 License.

## AI policy

This project follows the [Open Home Foundation AI Policy](AI_POLICY.md). In
short: AI tools are welcome as an aid, but you must fully understand and be
able to explain every change you submit. Contributions made by autonomous
agents are not accepted.
