# Release process

NexFetch currently publishes source code and, optionally, **unsigned preview
builds**. Code signing and notarization are not available yet, so binary builds
must be treated as development previews, not as trusted public releases.

## Policy

- Source code releases are always fine.
- A binary artifact may be published only as an **unsigned preview**, clearly
  labeled in the release title and notes.
- Never describe an unsigned artifact as a stable release, a verified publisher
  build, or "safe for everyone".
- Do not publish macOS binaries until Developer ID signing and notarization are
  available.
- Do not add auto-update until artifacts are signed; an unsigned updater is a
  remote-code-execution path.
- Never publish an artifact that fails manifest or checksum verification.
- Publish unsigned previews as **normal releases** (not GitHub pre-releases) so
  `releases/latest` and the version badge resolve. The title and notes carry the
  unsigned warning; the release is still not a stable/signed build.
- Never commit `release/` output or any bundled binary to Git.

The commands below use `0.9.4` as the example version; substitute the version
you are releasing.

## Prerequisites

- Windows x64 build machine with Node.js 24+ and Git.
- Python 3.12 with the `py` launcher (or pass `-Python python` to the helper
  build script when `py -3.12` is unavailable) if the torrent helper must be
  rebuilt.
- Dependencies installed with `npm ci`.
- The release commit merged into the integration branch (`develop` or `main`)
  before tagging.
- A clean working tree (`git status` shows no changes).

## 1. Choose the version

```powershell
npm version 0.9.4 --no-git-tag-version
```

This updates `package.json` and `package-lock.json` without creating a tag. Keep
the version bump in its own commit.

## 2. Run the quality gate

```powershell
npm ci
npm run check
npm run verify:manifest
```

Expected: typecheck passes, lint passes, all tests pass, and the pinned-binary
manifest validates.

## 3. Prepare and verify bundled binaries

```powershell
npm run fetch:win-binaries
```

- Installs only the versions pinned in `resources/binaries.manifest.json`.
- Verifies every redirect hop is HTTPS and checksums the archive and every
  extracted executable with SHA-256, including re-verifying final destinations
  before reporting installed versions.
- Rejects archive members that resolve outside the extraction directory and uses
  a random per-run temporary directory.
- Requires immutable release URLs. Never pin a rolling `latest` download URL:
  upstream rebuilds change the archive hash and block the release workflow.
- FFmpeg/ffprobe must use an FFmpeg-Builds **month-end snapshot** release
  (`autobuild-YYYY-MM-DD-...` dated on the last day of the month). Daily
  autobuilds are pruned by upstream after roughly two weeks, so
  `npm run verify:manifest` rejects mid-month pins. Refresh the FFmpeg pair
  monthly and update `resources/licenses/THIRD-PARTY-NOTICES.md` with the new
  version.
- Leaves already-correct files untouched and fails loudly on a mismatch.

If the torrent helper is missing:

```powershell
npm run build:torrent-helper
```

Then verify the installed set:

```powershell
npm run verify:binaries -- --require-installed
```

Expected output includes `yt-dlp: verified`, `ffmpeg: verified`,
`ffprobe: verified`, and `torrent-helper: locally built (not hash-pinned)`. The
source manifest intentionally leaves the locally built helper unpinned because
PyInstaller output is not reproducible enough for a stable committed hash. The
helper's Python dependencies are fully pinned with SHA-256 hashes in
`tools/torrent-helper/requirements.txt` (generated from `requirements.in` with
`pip-compile --generate-hashes --allow-unsafe`); `npm run build:torrent-helper`
installs them with `--require-hashes` and writes a fresh-build stamp to
`build/torrent-helper-build.json` containing the helper and lock hashes. When
`electron-builder` runs, the `beforePack` hook (`scripts/before-pack.cjs`)
refuses to pin a pre-existing helper without a matching fresh stamp, then hashes
the built helper and writes `build/binaries.manifest.json`, which is shipped as
`binaries.manifest.json`. Packaged builds fail closed and refuse to run any
bundled tool that lacks a verified pin; commit the helper hash only through the
generated packaging output, never by editing the source manifest by hand.

## 4. Build the application and installer

```powershell
# Optional: remove a previous build of this version
Remove-Item -Recurse -Force release\v0.9.4 -ErrorAction SilentlyContinue

npm run build
npx electron-builder --win nsis --config.directories.output=release/v0.9.4
```

Expected files:

```text
release/v0.9.4/NexFetch-Setup-0.9.4-x64.exe
release/v0.9.4/NexFetch-Setup-0.9.4-x64.exe.blockmap   (required by the release workflow)
release/v0.9.4/win-unpacked/NexFetch.exe
```

`electron-builder` reports that signing is skipped — expected. Do not attach the
`win-unpacked` folder to the release. The release workflow publishes GitHub
build provenance attestations for the installer and `SHA256SUMS.txt`; keep
`id-token: write` and `attestations: write` scoped to the release job, and only
tag commits that are reachable from `main`. After packaging, verify the hardened
Electron fuses and embedded ASAR integrity fuse:

```powershell
npm run verify:fuses -- release/v0.9.4/win-unpacked/NexFetch.exe
```

## 5. Smoke test the packaged build

Run the unpacked application before publishing:

```powershell
.\release\v0.9.4\win-unpacked\NexFetch.exe
```

Check:

1. The app opens without a crash dialog and renders from
   `app://nexfetch/index.html` with the built-in CSP meta tag and response
   header.
2. Settings → Dependencies shows yt-dlp, FFmpeg, and ffprobe with versions and
   source **Bundled**.
3. The torrent engine shows ready if the helper was built.
4. One small, lawful test download completes end-to-end.
5. The log folder contains no `binary_integrity_mismatch`, startup, or migration
   errors.
6. `npm run verify:fuses -- <NexFetch.exe>` reports all fuses matching the
   hardened configuration.

Optional tamper check (proves startup enforcement works): modify one byte of
`win-unpacked\resources\bin\win32-x64\ffmpeg.exe`, relaunch, and confirm
Dependencies shows **Check failed**. Restore the original file afterward.

If possible, install the actual installer on a clean Windows VM and confirm the
installed app starts and dependencies verify. SmartScreen's unknown-publisher
warning is expected for unsigned builds.

## 6. Generate checksums

```powershell
npm run release:checksums -- release/v0.9.4
```

This writes `release/v0.9.4/SHA256SUMS.txt` for the top-level distributable
files. Verify one hash manually:

```powershell
Get-Content .\release\v0.9.4\SHA256SUMS.txt
certutil -hashfile ".\release\v0.9.4\NexFetch-Setup-0.9.4-x64.exe" SHA256
```

Never publish the installer without the checksum file.

## 7. Commit and tag

```powershell
git add package.json package-lock.json README.md
git commit -m "Release v0.9.4"
git tag -a v0.9.4 -m "NexFetch v0.9.4 (unsigned preview)"
git push origin develop
git push origin v0.9.4
```

Tags are annotated because signing is not available. Pushing the tag starts
`.github/workflows/release.yml`, which checks out the tag, verifies the pinned
binaries, builds the app and torrent helper, writes `SHA256SUMS.txt`, and creates
the GitHub release. Confirm CI and CodeQL are green for the release commit.

## 8. Publish the GitHub release

The tag workflow publishes automatically:

- Title: `v0.9.4 (unsigned preview)`
- Assets: `NexFetch-Setup-0.9.4-x64.exe`, its `.blockmap`, and `SHA256SUMS.txt`
- Marked **Latest** (not a pre-release) so `releases/latest` and the README
  download button resolve
- Unsigned warning included in the notes

If you must publish manually, use the repository's **Releases** page with the same
title and assets. Do not mark it as a pre-release. Use the suggested notes:

```markdown
## Unsigned preview build

This build is not code-signed. Windows SmartScreen will show an unknown-publisher
warning. Do not treat it as a stable release; use it for testing only.

Verify your download before running:

    certutil -hashfile "NexFetch-Setup-0.9.4-x64.exe" SHA256

Compare the result with SHA256SUMS.txt attached to this release. A checksum
mismatch means the file is not the published build — do not run it.

See docs/release-process.md for the full policy.
```

The release workflow requires the installer, `.blockmap`, and `SHA256SUMS.txt`.
The equivalent CLI command is:

```powershell
gh release create v0.9.4 `
  "release/v0.9.4/NexFetch-Setup-0.9.4-x64.exe" `
  "release/v0.9.4/NexFetch-Setup-0.9.4-x64.exe.blockmap" `
  "release/v0.9.4/SHA256SUMS.txt" `
  --title "v0.9.4 (unsigned preview)" `
  --notes-file release-notes.md `
  --latest
```

## 9. Post-release checks

- Download the attached installer once from GitHub and re-verify its SHA-256
  against the attached checksum file (catches upload corruption).
- Confirm the release is marked **Latest** and the README download button resolves.
- Confirm the CI and CodeQL runs for the release commit are green.
- Watch Dependabot and security advisories. Publish a new patch preview for
  fixes; never replace an existing artifact silently.
- Keep the unsigned-preview policy in place until signing exists.

## What not to do yet

- Do not label any build "stable" or "verified publisher".
- Do not distribute the `.exe` outside GitHub without the checksum file and the
  unsigned warning.
- Do not publish macOS builds; they require Developer ID signing and
  notarization.
- Do not enable auto-update; unsigned updates are a code-execution risk.

## Gate before a stable binary release

All of the following must be complete before promoting a build beyond preview:

- Windows Authenticode signing with timestamping (OV/EV or Azure Trusted
  Signing).
- macOS Developer ID signing, hardened runtime, notarization, and stapling if
  macOS is distributed.
- A tag-driven release workflow that verifies pinned inputs and signs artifacts
  with isolated secrets.
- Full third-party license texts and the LGPL source offer inside the shipped
  application.
- Published checksums and (once signing exists) signature verification
  instructions.

See `resources/licenses/THIRD-PARTY-NOTICES.md` for bundled component licensing
and `SECURITY.md` for maintainer repository settings.
