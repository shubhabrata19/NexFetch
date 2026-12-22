# Bundled runtime dependencies

NexFetch uses `yt-dlp`, `ffmpeg`, and `ffprobe` for media downloads, plus the
bundled `nexfetch-torrent-helper` for BitTorrent and info-hash metadata lookups.

## Layout

```text
resources/
  assets/
    nexfetch_icon.png
    NexFetch Universal Download Manager Logo.png
  bin/
    win32-x64/
      yt-dlp.exe
      ffmpeg.exe
      ffprobe.exe
      nexfetch-torrent-helper.exe
  licenses/
  binaries.manifest.json
```

`resources/bin/*` is ignored by Git because the binaries are large. The
`.gitkeep` file keeps the parent directory available in clean checkouts. Only
`win32-x64` is currently pinned in the manifest; macOS/Linux entries and folders
are added when those builds are produced and verified.

## Brand assets

`assets/nexfetch_icon.png` is the master application icon. The renderer uses a
generated 256px copy for the sidebar and boot screen. Generate the platform icon
set from the master image with:

```bash
npm run icons
```

`electron-builder.yml` copies `assets/nexfetch_icon.png` into the packaged
application's `resources/assets` directory. The generated Windows, macOS, and
Linux icon files live under `build/`.

## Integrity

`resources/binaries.manifest.json` is the source of truth for pinned runtime
binaries. It records the exact version, download URL, archive member path, and
SHA-256 hash for each platform. It is tracked in Git and is validated before
fetching or packaging.

The source manifest marks the locally built torrent helper as unpinned
(`"sha256": null`) because PyInstaller output is not reproducible enough for a
stable committed hash. Its Python dependencies are fully pinned with SHA-256
hashes in `tools/torrent-helper/requirements.txt`, and
`npm run build:torrent-helper` writes a fresh-build stamp to
`build/torrent-helper-build.json`.

At packaging time, `scripts/before-pack.cjs` (the `beforePack` hook) verifies that
the helper matches a fresh build stamp for the current requirements lock, then
hashes the helper that is actually shipped and writes the pinned, generated
manifest to `build/binaries.manifest.json`. That generated manifest is copied
into the packaged application as `binaries.manifest.json` and packaged builds
require a verified pin for every bundled tool; they never fall back to `PATH` or
development overrides. Never edit or commit the generated manifest by hand.

Verification happens twice:

1. `scripts/fetch-win-binaries.ps1` downloads only HTTPS URLs from the manifest
   and verifies the archive and every extracted executable before installing it.
2. `DependencyService` hashes bundled pinned binaries at startup and refuses to
   run one whose SHA-256 does not match the packaged manifest.

Check the manifest and any installed binaries before packaging:

```bash
npm run verify:manifest
npm run verify:binaries -- --require-installed
```

## Development

On Windows:

```bash
npm run fetch:win-binaries
```

This installs the exact versions recorded in the manifest and fails loudly on a
checksum mismatch. It is not a floating "latest" download.

During development, tools can also be found on `PATH` or via
`NXF_YTDLP_PATH`, `NXF_FFMPEG_PATH`, `NXF_FFPROBE_PATH`, and
`NXF_TORRENT_HELPER_PATH`. Build the Windows torrent helper with:

```bash
npm run build:torrent-helper
```

The build script uses `py -3.12` to create `.venv-torrent-helper`; pass
`-Python python` (or another interpreter path) to the underlying
`scripts/build-torrent-helper.ps1` when the launcher is unavailable.

## Packaging

`electron-builder.yml` copies `resources/bin` to `resources/bin` inside the
packaged application through `extraResources`, and copies the generated
`build/binaries.manifest.json` to the application resources root.
`DependencyService` resolves `process.resourcesPath/bin/<platform>-<arch>/...`
in packaged builds and verifies pinned binaries against that packaged manifest.

Before distributing public release artifacts:

- Include license notices and source offers for bundled LGPL components.
- Sign nested executables on macOS and Windows.
- Review FFmpeg's build configuration and licensing for each release.
- Do not fetch or execute unverified binaries at runtime.
