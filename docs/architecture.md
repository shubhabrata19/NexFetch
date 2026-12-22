# Architecture

NexFetch is an Electron application with a sandboxed React renderer, a narrow
preload bridge, and a main process that owns downloads, persistence, and child
processes. Engines are independent adapters behind one queue.

## Process boundaries

```mermaid
flowchart LR
  R["React renderer<br/>sandboxed, no Node"] -->|typed IPC| P["Preload bridge<br/>frozen narrow API"]
  P -->|validated invoke| M["Electron main"]
  M --> Y["yt-dlp process"]
  M --> H["HTTP engine<br/>fetch + streams"]
  M --> T["libtorrent helper<br/>JSON-lines stdio"]
  M --> D[("SQLite<br/>jobs · settings")]
  M --> L["Local logs<br/>redacted, rotated"]
```

- **Renderer** — React UI, presentation state only. No filesystem, shell, process,
  or raw Electron access.
- **Preload** — `contextBridge` exposing explicit application functions (never a
  generic dispatcher). API surface: `src/shared/ipc/api.ts`.
- **Main** — window lifecycle, IPC validation, dialogs, settings, queue,
  persistence, dependency verification, and engine supervision.
- **Shared** — domain types, IPC contracts, Zod validation, filename/path policy,
  and pure selection logic used by both processes.

See [features](features.md) for behaviour and
[the security policy](../SECURITY.md) for the threat model.

## Renderer and theming

- Views are `Downloads` (YouTube, Direct file, and Torrent source tabs plus the
  persistent activity queue rail), `Torrents` (searchable list, detail workspace
  with Files / Speed / Peers / Trackers / Discovery tabs), `History`, and
  `Settings`.
- The resolved theme is applied as `data-theme="light|dark"` plus
  `data-skin="prism|ember|citrus|velvet"` on the document root. The light skin
  only affects light mode; dark mode has its own palette. The main process uses
  the same shared `appearanceBackground()` value for the browser window's boot
  background so there is no white flash while React loads.
- Appearance changes are persisted through the typed settings API. The sidebar
  quick toggle flips between light and dark; the light palette picker appears in
  **Settings → Appearance** only while the resolved theme is light.
- The development-only screenshot harness (`src/main/dev-capture.ts`) runs when
  `!app.isPackaged` and `NEXFETCH_CAPTURE=1`. It uses an isolated user-data
  directory, switches views with a renderer event, captures PNGs, and quits. It
  is never available in packaged builds.

## Download flow

1. A source is classified by the engine registry (YouTube URL, HTTP/HTTPS URL,
   `.torrent` file, or info hash). Higher-priority engines can block generic
   fallbacks; ambiguity is rejected.
2. The engine produces a preview and a short-lived preview token. The main
   process caches at most 20 previews for 15 minutes.
3. A job stores a typed `DownloadEngine` selection plus normalized metadata in
   SQLite. The shared queue schedules it.
4. The engine writes into a per-job workspace under
   `<destination>/.nexfetch-tmp/<jobId>` (except torrents, which write directly to
   their destination). Output paths are re-verified before finalization.
5. Completion moves the output into the destination with conflict-safe names;
   cancellation removes the workspace. Finalized direct files receive the
   Windows Mark-of-the-Web; torrent payloads with risky extensions (executables,
   scripts, installers, macro-enabled documents, disk images) receive it too.

## Engine contract

Each adapter declares capabilities rather than pretending every protocol supports
the same operations:

| Engine     | Preview         | Formats        | Pause/resume      | Checksum           | Seeding  |
| ---------- | --------------- | -------------- | ----------------- | ------------------ | -------- |
| YouTube    | Yes             | Yes            | No (cancel/retry) | No                 | No       |
| HTTP       | Yes             | No             | Yes               | Optional SHA-256   | No       |
| BitTorrent | Metadata lookup | File selection | Yes               | Piece verification | Explicit |

The core owns job identity, scheduling, retries, persistence, verification calls,
and UI events. Engines own protocol transfer behaviour and protocol-specific
details.

## Child processes and safety

- All child processes use argument arrays with `shell: false`; no shell-string
  interpolation.
- A restricted environment allowlist is passed to `yt-dlp`, FFmpeg, ffprobe, and
  the torrent helper.
- yt-dlp receives only a canonical `https://www.youtube.com/watch?v=<id>` URL
  derived from a host-validated input.
- Magnet URIs are parsed locally. Only the canonical info hash, a sanitized
  display name, and scheme-filtered trackers cross the process boundary; the
  helper rejects trackers that resolve to private/local hosts, IPv4-mapped IPv6
  and NAT64/6to4/Teredo addresses, fails closed on DNS errors, and applies the
  same ranges to the libtorrent IP filter. DHT-resolved metadata is validated
  and sanitized before it is cached or previewed.
- Torrent metadata must use a single shared top-level folder; entries with
  mixed roots or symbolic-link attributes are rejected by the helper and the
  desktop save-layout logic defensively refuses the parent-directory layout
  branch for mixed roots.
- The torrent helper is spawned by the main process and communicates over
  stdin/stdout only. It has no sockets, HTTP API, or web UI. Every helper
  response and event is runtime-validated with Zod schemas before use. Helper
  resolution goes through `DependencyService`, so packaged builds only spawn
  the hash-verified bundled executable.
- Bundled yt-dlp/FFmpeg/ffprobe binaries are pinned in
  [`resources/binaries.manifest.json`](../resources/binaries.manifest.json),
  verified during fetch, and re-hashed at startup. The locally built torrent
  helper is pinned through a hash-locked Python requirements file and a
  fresh-build stamp (`build/torrent-helper-build.json`) that
  `scripts/before-pack.cjs` verifies before hashing the helper into the
  generated manifest; packaged builds require a verified pin for every bundled
  tool and never fall back to PATH or development overrides.
- HTTP downloads validate every redirect hop, reject HTTPS-to-HTTP downgrade
  hops, refuse transparently compressed responses, enforce the previewed size
  (and a hard ceiling for unknown-length bodies), and re-check free space while
  streaming. Loopback/private/link-local/transition addresses require approval
  bound to the host and its exact resolved address set; cloud metadata
  addresses are denied. Connections are pinned to the validated DNS result.
  Renderer-supplied destinations and `.torrent` paths must come from native
  pickers or approved roots.
- Finalization re-validates workspace confinement before moving files and
  applies Mark-of-the-Web via `src/main/services/zone-identifier.ts`. The risky
  extension list is shared conceptually with the helper's executable-extension
  check (UI badges and finalization agree).

## Persistence

SQLite schema (`src/main/storage/migrations.ts`):

- `jobs` — indexed columns plus a JSON payload validated by
  `normalizePersistedJobRecord` on read.
- `job_attempts` — per-attempt status/timestamps.
- `settings` — single JSON row.
- `meta` — migration markers (for example, one-time JSON job import).

Schema upgrades create a `VACUUM INTO` backup before migrating. A corrupt database
is moved aside and recreated rather than crashing the app. App-owned data files
and directories use owner-only permissions on POSIX, archived
`.corrupt`/`.migrated`/`backup` artifacts are pruned after 30 days (the newest
copy of each kind is kept), and cached torrent metadata is removed when its last
referencing job is deleted and during startup cleanup.

## Security baseline

- `app.enableSandbox()`, `contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`.
- Packaged builds serve the renderer from the privileged `app://nexfetch`
  scheme with path-confinement checks, a built-in CSP `<meta>` tag, and a CSP
  response header (development uses the Vite server with header delivery); all
  permission requests are denied.
- New windows, external navigation, and webviews blocked.
- Electron fuses disable `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`, CLI inspector
  arguments, and extra `file://` privileges, enable cookie encryption, and
  require only `app.asar` with embedded ASAR integrity validation; release CI
  verifies the fuse wire with `scripts/verify-fuses.mjs`.
- IPC handlers verify sender ID and main-frame identity, then Zod-validate.
- Errors returned to the renderer are generic; diagnostics stay in local logs.
- The logger redacts token/secret/password/cookie/authorization/api-key keys and
  rotates at 5 MB.
- Downloads are confined to the user-selected destination with traversal checks
  at every finalization boundary.

## Repository map

```text
src/
  main/       Electron main process, IPC, services, engines, storage
  preload/    contextBridge surface
  renderer/   React UI
  shared/     domain, IPC contracts, validation, security helpers
tools/
  torrent-helper/  Python libtorrent JSON-lines helper
tests/        Vitest unit tests and helper tests
resources/    pinned binary manifest, licenses, assets
docs/         features, architecture, release process, screenshots
scripts/      binary fetch/verify, checksums, screenshots, icon generation
```

## Testing

Vitest covers engine selection and registry contracts, YouTube URL
classification, format mapping, quality and selection policy, HTTP URL
validation, ranged resume, local/private host approval, network policy and DNS
pinning, filename/path policy, Mark-of-the-Web, torrent hash/magnet/path and
save-layout validation, file priorities, queue-card models, speed history,
helper schemas and client, SQLite persistence, artifact retention, process
supervision, preview caching, dependency integrity, the `app://` protocol and
CSP, theme resolution, before-pack helper pinning, and Electron fuse
verification.

CI runs typecheck, lint, unit tests, manifest validation, and a production build
on Ubuntu and Windows, plus Python 3.12 safety tests for the torrent helper.
The release workflow re-validates the manifest, installed binaries, fresh helper
build, and fuses before packaging, then writes checksums and publishes build
provenance attestations for the installer and `SHA256SUMS.txt`.
