<div align="center">
  <img src="docs/images/nexfetch-logo.png" width="96" alt="NexFetch logo" />
  <h1>NexFetch</h1>
  <p><strong>A calm, secure, universal download manager for Windows.</strong><br />
  YouTube · Direct files · BitTorrent — one queue, one history, one local app.</p>
</div>

<p align="center">
  <a href="https://github.com/shubhabrata19/NexFetch/releases/latest">
    <img src="https://img.shields.io/badge/Download-Latest%20release-2ea44f?style=for-the-badge&logo=github&logoColor=white" alt="Download the latest release" />
  </a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/shubhabrata19/NexFetch?label=release&color=8b1e3f" alt="Latest release" />
  <img src="https://img.shields.io/github/actions/workflow/status/shubhabrata19/NexFetch/ci.yml?label=CI" alt="CI status" />
  <img src="https://img.shields.io/github/actions/workflow/status/shubhabrata19/NexFetch/codeql.yml?label=CodeQL" alt="CodeQL status" />
  <img src="https://img.shields.io/badge/license-Apache--2.0-8b1e3f" alt="Apache-2.0 license" />
  <img src="https://img.shields.io/badge/platform-Windows%20x64-0078D4" alt="Windows x64" />
  <img src="https://img.shields.io/badge/electron-45-47848F?logo=electron&logoColor=white" alt="Electron 45" />
</p>

> [!WARNING]
> Release builds are currently **unsigned previews**. Windows SmartScreen will
> warn about an unknown publisher. Verify `SHA256SUMS.txt` before running any
> installer. See the [release process](docs/release-process.md) for the policy.

## Screenshots

<p align="center">
  <img src="docs/images/downloads-youtube.png" width="49%" alt="YouTube download workspace with a link field and the activity queue" />
  <img src="docs/images/downloads-http.png" width="49%" alt="Direct file download workspace with a URL field and the activity queue" />
  <img src="docs/images/downloads-torrent.png" width="49%" alt="Torrent download workspace with info-hash lookup, magnet input, and .torrent drop zone" />
  <img src="docs/images/torrents.png" width="49%" alt="Torrents workspace showing a file tree, live stats, transfer limits, and discovery controls" />
  <img src="docs/images/history.png" width="49%" alt="Download history with engine-specific filters for files, videos, and torrents" />
  <img src="docs/images/settings.png" width="49%" alt="Settings for download folder, concurrency, speed limits, and appearance" />
</p>

## Themes

Follow Windows or choose a fixed **Light** or **Dark** appearance. Light mode
includes four selectable palettes — **Prism**, **Ember**, **Citrus**, and
**Velvet** — picked under **Settings → Appearance**. The sidebar button switches
between light and dark at any time; dark mode keeps its own dedicated look.

<p align="center">
  <img src="docs/images/settings-appearance.png" width="49%" alt="Appearance settings with System, Light, and Dark choices and the Prism light palette selected" />
  <img src="docs/images/themes/dark.png" width="49%" alt="Dark theme Torrents workspace" />
</p>
<p align="center">
  <img src="docs/images/themes/prism.png" width="49%" alt="Prism light theme with porcelain canvas and cool pastel accents" />
  <img src="docs/images/themes/ember.png" width="49%" alt="Ember light theme with warm ivory canvas and espresso accents" />
</p>
<p align="center">
  <img src="docs/images/themes/citrus.png" width="49%" alt="Citrus light theme with lemon canvas and leaf-green accents" />
  <img src="docs/images/themes/velvet.png" width="49%" alt="Velvet light theme with paper canvas and bold flat colour blocks" />
</p>

## What it does

| ▶️ YouTube                                                                                                                                               | 🌐 Direct files                                                                                                                                                         | 📦 BitTorrent                                                                                                                                                                                |
| :------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Actual formats up to **2160p**<br />Best-up-to-4K, manual, or audio-only<br />HDR / FPS / original-audio badges<br />FFmpeg merge + ffprobe verification | HEAD-first probing, bounded redirects<br />Range resume with ETag/Last-Modified checks<br />Optional SHA-256 verification<br />Pause/resume and conflict-safe filenames | `.torrent` files, v1/v2 info hashes, magnet links<br />Metadata-only DHT lookup<br />Folder-tree priorities, peers, trackers, discovery, verification<br />Explicit, user-controlled seeding |

One queue, one history, and one SQLite database power all three engines. Queue
cards stay engine-aware: videos show their chosen format, audio, and container;
direct files show MIME type, resumability, and checksum state; torrents show
seeds, peers, ratio, upload, and hash version. Torrent metadata is sanitized
before use, downloads are confined to the destination you choose, and nothing
leaves your machine — **no telemetry, no accounts, no cloud**.

- **Built for torrents** — searchable, filterable torrent list; sortable file
  tree with editable priorities; live **Speed** graph; sortable peers and
  trackers; and a discovery panel for DHT/PEX/LSD, incoming peers, NAT mapping,
  and listen port.
- **Calm desktop UI** — a persistent activity queue, system-aware light/dark
  themes with four light palettes, keyboard-accessible controls, and clear
  status cues that do not rely on color alone.
- **Private by default** — local SQLite storage, redacted rotating logs, pinned
  and SHA-256-verified runtime binaries, Mark-of-the-Web on completed files, and
  network rules that block cloud metadata endpoints and require confirmation for
  local/private hosts.

## Using NexFetch

1. **Pick a source** on **Downloads** — YouTube, Direct file, or Torrent.
2. **Preview before you commit.**
   - **YouTube:** paste a watch, `youtu.be`, Shorts, live, embed, or Music link.
     NexFetch reads the actual formats up to **2160p**; choose best-up-to-4K,
     pick a specific video format plus audio, or go audio-only.
   - **Direct file:** paste an `http://` or `https://` file link to probe its
     filename, type, size, and resumability. Add an optional SHA-256 checksum or
     a one-time start time.
   - **Torrent:** drop a `.torrent` file (up to 10 MB), paste a v1/v2 info hash,
     or paste a magnet link. Metadata lookups run separately from downloads and
     never allocate payload files.
3. **Start the download.** The **Queue** rail shows active and recent jobs with
   speed, progress, and ETA. Pause/resume applies to direct files and torrents;
   stop or retry any engine. Direct files resume from their validated range, and
   YouTube jobs can be cancelled and retried.
4. **Tune torrents in Torrents.** Filter by Setup/Active/Seeding/Done, search
   the list, and open the detail tabs:
   - **Files** — collapsible folder tree, search, sort, bulk priority actions
     (skip / low / normal / high), executable warnings, and progress per file.
     Priorities stay editable while queued, downloading, paused, verifying, or
     seeding; press **Apply priorities** to commit changes.
   - **Speed** — last three minutes of per-torrent download and upload speed,
     plus current/peak/average and ratio statistics.
   - **Peers** and **Trackers** — sortable tables and **Find more peers**.
   - **Discovery** — DHT/PEX/LSD status, incoming connections, listen port, NAT
     mapping, DHT nodes, and web-seed policy.
   - **Transfer limits** — per-torrent download/upload caps and connected-peer
     cap. Leave a field blank to inherit the global limit; `0` means unlimited.
   - **Seeding** — seeding is explicit. Choose **Keep seeding after completion**
     per torrent or **Keep seeding** / **Stop seeding** later. Seeding never
     resumes automatically on restart.
5. **Stay organized.** **History** filters All / Files / Videos / Torrents.
   Completed files open in their folder. Removing an entry keeps its files on
   disk by default; the confirmation dialog offers an opt-in **Also delete … from
   disk** checkbox for torrents in any state. **Settings** covers the download
   folder, concurrency, parallel connections, speed caps, torrent behavior,
   appearance, runtime dependencies, and updates.

## Download

[**Download the latest release →**](https://github.com/shubhabrata19/NexFetch/releases/latest)

**Requirements:** Windows 10 or 11 (x64), an internet connection to fetch
content, and free disk space for what you download. yt-dlp, FFmpeg, ffprobe, and
the BitTorrent helper are bundled and verified at startup.

1. Open the latest release and download `NexFetch-Setup-<version>-x64.exe` plus
   `SHA256SUMS.txt`.
2. Verify the installer (PowerShell):

   ```powershell
   certutil -hashfile "NexFetch-Setup-<version>-x64.exe" SHA256
   ```

   The result must match the line in `SHA256SUMS.txt`. If it does not, do not run
   the file.

3. Run the installer. SmartScreen's unknown-publisher warning is expected for
   unsigned previews. Choose your download folder under **Settings → Downloads**
   after first launch.

NexFetch never auto-updates. **Settings → About → Check for updates** opens this
same release page in your browser; you install a newer preview manually.

## Build from source

<details>
<summary><b>Development setup</b> — Windows x64, Node 24+, Python 3.12 for the torrent helper</summary>

Prerequisites:

- Windows x64 (the current packaging target)
- Node.js 24+ and npm
- Git
- Python 3.12 with the `py` launcher (only needed to rebuild the torrent helper)

```powershell
npm ci
npm run fetch:win-binaries      # pinned, SHA-256 verified yt-dlp, FFmpeg, and ffprobe
npm run build:torrent-helper    # libtorrent helper via PyInstaller (uses py -3.12)
npm run dev
```

If `py` does not resolve Python 3.12, point the helper build at another
interpreter explicitly:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-torrent-helper.ps1 -Python "C:\Path\To\python.exe"
```

Useful commands:

| Command                                                               | Purpose                                                              |
| --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `npm run dev`                                                         | Run the app from source                                              |
| `npm run check`                                                       | Typecheck, lint, and run the unit tests                              |
| `npm run format` / `npm run format:check`                             | Format with Prettier / verify formatting                             |
| `npm run build`                                                       | Typecheck and build main, preload, and renderer                      |
| `npm run verify:manifest`                                             | Validate the pinned binary manifest                                  |
| `npm run verify:binaries -- --require-installed`                      | Verify installed binaries and helper presence                        |
| `npm run screenshots`                                                 | Capture selected views from an isolated seeded profile               |
| `npm run screenshots:readme`                                          | Regenerate the full README screenshot set, including all five themes |
| `npm run package:win`                                                 | Build the Windows installer                                          |
| `npm run verify:fuses -- release\<version>\win-unpacked\NexFetch.exe` | Verify Electron fuses in a packaged build                            |
| `npm run release:checksums -- release/<version>`                      | Write `SHA256SUMS.txt`                                               |

Development builds resolve tools from `resources/bin/<platform>-<arch>/`, then
`PATH`, and accept `NXF_YTDLP_PATH`, `NXF_FFMPEG_PATH`, `NXF_FFPROBE_PATH`, and
`NXF_TORRENT_HELPER_PATH` overrides. Packaged builds only use bundled,
integrity-verified binaries.

The screenshot harness runs only in development builds against a temporary
seeded profile — your real library is never touched. `npm run screenshots`
accepts `-Views`, `-Theme dark|light`, `-Skin prism|ember|citrus|velvet`,
`-PausedDemo`, and `-OutDir`; for example:

```powershell
npm run screenshots -- -Theme light -Skin ember -Views "torrents" -PausedDemo -OutDir "docs/images/themes"
```

</details>

## How it works

```mermaid
flowchart LR
  UI["React renderer<br/>sandboxed · no Node"] -->|typed IPC| Bridge["Preload bridge<br/>frozen API surface"]
  Bridge --> Main["Electron main<br/>validation · queue · storage"]
  Main --> YT["yt-dlp<br/>YouTube metadata + media"]
  Main --> HTTP["HTTP engine<br/>fetch · Range resume"]
  Main --> BT["libtorrent helper<br/>JSON-lines stdio"]
  Main --> DB[("SQLite<br/>jobs · settings")]
```

The renderer never receives filesystem, shell, or process access. The main process
validates every IPC request, spawns child processes without a shell, and verifies
output paths before finalization. Read [architecture](docs/architecture.md) for
the full design.

## Security by default

| Guarantee              | Implementation                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Renderer isolation     | `sandbox`, `contextIsolation`, no Node integration, strict CSP, `app://nexfetch` in packaged builds                       |
| Narrow attack surface  | Frozen preload API, sender-checked IPC, Zod validation, Electron fuses + ASAR integrity verification                      |
| Safe execution         | Argument arrays, `shell: false`, environment allowlist, SHA-256 pinned binaries re-verified at startup                    |
| Safe filesystem writes | Workspace confinement, path-traversal rejection, conflict-safe names, Mark-of-the-Web on downloads                        |
| Network boundaries     | Redirect-hop validation, DNS pinning, cloud-metadata denial, private-host approval, tracker/peer IP filtering             |
| Untrusted torrent data | Bounds-checked bencode, metadata sanitization, tracker/IP filtering, web seeds stripped, single top-level folder enforced |
| Local by design        | No telemetry, no accounts, redacted rotating local logs, owner-only data permissions on POSIX                             |

Security issues should be reported privately — see [SECURITY.md](SECURITY.md).

## Supported sources

| Source       | Accepted                                                                        | Not accepted                                                   |
| ------------ | ------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| YouTube      | Watch, `youtu.be`, Shorts, live links, embed, mobile, Music, `youtube-nocookie` | Playlists, channels, search pages, private/members-only videos |
| Direct files | `http://` and `https://` links                                                  | Links with embedded credentials, HTML pages                    |
| BitTorrent   | `.torrent` files, v1/v2 info hashes, magnet links (local parse)                 | Torrent search/indexing                                        |

Links to loopback, private-network, or link-local addresses require explicit
per-session confirmation bound to the host and its resolved addresses; cloud
metadata addresses are always denied. NexFetch does not bypass DRM, paywalls,
private-video restrictions, or geo-blocks. Only download content you own or are
permitted to download.

## Roadmap

| Status     | Item                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------- |
| ✅ Shipped | YouTube up to 4K, direct HTTP/HTTPS, BitTorrent with magnets, metadata lookups, file priorities, and seeding        |
| ✅ Shipped | System/light/dark themes with Prism, Ember, Citrus, and Velvet light palettes; per-torrent speed graphs             |
| ✅ Shipped | Pinned/verified binaries, CI, CodeQL, Dependabot, security hardening, release checksums and provenance attestations |
| 🔜 Next    | Code signing and notarization, tag-driven signed releases                                                           |
| 🔜 Next    | Package-manager distribution (winget/Scoop)                                                                         |
| 🧭 Later   | Cross-platform packaging, local-swarm end-to-end tests                                                              |

## Documentation

- [Features](docs/features.md) — every capability and limitation in detail.
- [Architecture](docs/architecture.md) — process boundaries, engines, storage,
  security model, and testing.
- [Release process](docs/release-process.md) — checksums, unsigned-preview policy,
  and the signing gate.
- [Bundled binaries](resources/README.md) and
  [third-party notices](resources/licenses/THIRD-PARTY-NOTICES.md).
- [Torrent helper protocol](tools/torrent-helper/README.md).
- [Security policy](SECURITY.md).

## Responsible use

NexFetch does not include DRM circumvention, paywall bypass, private-video access,
credential theft, or geo-restriction bypass. Only download content you own or are
permitted to download. You are responsible for complying with copyright law, the
terms of service of the source site, and local law. The project is not affiliated
with YouTube or any other source platform.

## License

NexFetch is licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE)
for bundled third-party components:

- [yt-dlp](https://github.com/yt-dlp/yt-dlp) — Unlicense
- [FFmpeg](https://ffmpeg.org) (LGPL build) — LGPL-3.0-or-later
- [libtorrent](https://libtorrent.org) — BSD-3-Clause
- [Electron](https://www.electronjs.org), [React](https://react.dev) — MIT

<p align="center"><sub>Built for people who want one dependable download queue — not five browser extensions.</sub></p>
