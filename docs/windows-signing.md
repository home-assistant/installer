# Windows signing

The Windows builds of `main` and of releases are signed with the Open Home
Foundation's [Azure Artifact Signing](https://learn.microsoft.com/azure/artifact-signing/)
account, so Windows names the Open Home Foundation as the publisher of the
app, the installer and the uninstaller. Pull request builds stay unsigned.

## Setup

The Azure side is shared with the other Open Home Foundation desktop apps
(ESPHome, Music Assistant) and managed by the Foundation's IT:

- Artifact Signing account `openhomefoundation` in Switzerland North
  (`https://swn.codesigning.azure.net/`), with the Foundation's organization
  identity validated.
- Public Trust certificate profile `ohf-public`.
- An Entra app with the **Artifact Signing Certificate Profile Signer** role,
  and a GitHub federated credential for exactly
  `repo:home-assistant@13844975/installer@1225506497:environment:release`
  (issuer `https://token.actions.githubusercontent.com`, audience
  `api://AzureADTokenExchange`). There is no client secret.

The repository's OIDC settings use the default subject template with
**immutable subject claims** turned on, so the subject carries the
organization and repository IDs (`13844975` and `1225506497`) next to their
names. A different repository that took over the name after a rename,
transfer or deletion gets other IDs and can't match the credential. If either
setting changes, or the repository is renamed or transferred, the subject
changes and the credential must be updated to match.

The repository's `release` environment, which only `main` may deploy to, has
these secrets:

| Secret            | Value                            |
| ----------------- | -------------------------------- |
| `AZURE_CLIENT_ID` | The Entra app's client ID        |
| `AZURE_TENANT_ID` | The Foundation's Entra tenant ID |

They identify the app, they don't grant anything, so they could be variables
too; they are secrets so the IDs stay out of the logs. Only a run bound to the
`release` environment gets an OIDC token Azure accepts. The endpoint, account,
profile and expected publisher are not secret either and are set in the build
job of [`ci.yml`](../.github/workflows/ci.yml). A missing secret fails the
build; there is no unsigned fallback on `main`.

The environment's deployment rule is what keeps other branches from signing:
a workflow on another branch that selects `release` would get the same OIDC
subject if the environment allowed it. Keep it limited to `main`.

## How a build signs

The Windows leg of the `build` job only compiles on `main` and in release
runs. It hands `home-assistant-installer.exe`, `hai-live`, `Cargo.toml` and
`Cargo.lock` to the `sign-windows` job as a short-lived artifact, the
manifests so a release run bundles with its release version. `sign-windows`
is the only job that binds to the `release` environment and has
`id-token: write`, and it compiles nothing.

[`windows-signing.ps1`](../.github/scripts/windows-signing.ps1) does the work
there:

1. **Prepare** downloads fixed versions of SignTool (Windows SDK build tools)
   and Microsoft's Artifact Signing client from NuGet, checks their SHA256
   hashes before unpacking them, and writes a Tauri config with a
   `signCommand` that calls the script again. The client may only use the
   Azure CLI credential; environment, managed identity, developer tool and
   interactive fallbacks are excluded.
2. The workflow signs in to the Azure CLI with the run's OIDC token.
3. `tauri bundle` with that config calls **Sign** for the app before it is
   packaged, for the NSIS uninstaller while packaging, and for the installer
   afterwards. Each file is signed with SHA256 and an RFC 3161 timestamp from
   Microsoft, then checked with `signtool verify` and
   `Get-AuthenticodeSignature`: the signature must be valid, timestamped, and
   from a certificate whose subject, parsed as an X.500 name, has exactly
   one common name, the Open Home Foundation. Artifact Signing's
   certificates are short-lived, so the rest of the subject isn't pinned.
4. The workflow runs **Verify** on the final installer once more, signs out
   of Azure and removes the tools.

Tauri ignores the exit status of the uninstaller's signing command, so
[`windows-signing.nsh`](../.github/scripts/windows-signing.nsh) adds a
finalizer that verifies the uninstaller and must return 0, which makes a
failed signature stop the build. Tauri also puts the unsigned app binary back
after bundling, so the app is verified inside the sign command, before it is
packaged, rather than afterwards.

### Trust boundary

No cargo build script, proc macro or frontend build runs where the OIDC
token can be requested, so none of them can sign whatever they like. The
`build` job still produces the app that gets signed: a compromised build
could tamper with the `home-assistant-installer.exe` it hands over and get
that signed. In `sign-windows` itself, the code that runs is the checked-out
repository, the Tauri CLI and the pinned signing tools; pnpm runs no
dependency build scripts, and the job uses no pnpm or cargo cache.

## Tests

The `test-windows-signing` CI job runs the script against a mock signer and
compiles NSIS fixtures that check a failed signature or verification stops
the build. They never sign anything or run an installer, so they don't cover
Azure, the certificate or Windows itself.

After a signing change, check a build from `main` on a clean Windows machine:
the publisher in the installer's and the installed app's file properties,
the UAC prompt, installing, updating and uninstalling.

## SmartScreen

Signing doesn't buy instant SmartScreen reputation. It builds up for the
publisher over releases and downloads, so the first signed releases may still
warn; the warning then names the Open Home Foundation instead of an unknown
publisher. A release can be submitted to Microsoft at
<https://www.microsoft.com/wdsi/filesubmission> to speed that up.

## Releasing without signing

When signing is broken, a release can still go out: start the release run
with **Sign the Windows installer** unchecked. The Windows build job then
bundles the installer unsigned, as for a pull request, `sign-windows` is
skipped, and the release job accepts that, warns about it and says in the
release notes that the Windows installer is unsigned. The update is still
signed with the update key, so installed copies update to it as usual.
SmartScreen warns about the unsigned installer and names no publisher.
Pushes to `main` always sign, so a broken signing setup still fails them.
