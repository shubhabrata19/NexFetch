# Features

NexFetch is a Windows x64 desktop download manager with three independent
engines behind one queue, one history, and one persistence layer.

## YouTube

- Accepts `youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be`,
  Shorts, live, embed, mobile, and `youtube-nocookie.com` video links. Links
  with embedded credentials are rejected.
- Resolves metadata through `yt-dlp` with bounded output, timeouts, and canonical
  URL validation; arbitrary URLs never reach the extractor.
- Shows the actual available formats up to **2160p** — never invented quality
  options. 8K/4320p is excluded by policy.
- **Best available up to 4K**, manual video selection, and audio-only mode, with
  HDR, FPS, adaptive-video, and original-audio badges where they apply.
- Prefers original-language audio when translated tracks exist; dubbed tracks are
  never selected implicitly.
- Merges adaptive video and audio with FFmpeg, then verifies resolution and audio
  presence with `ffprobe` before marking the job complete.
- Parallel fragment downloads (1–16 connections) and a per-download speed cap.
  Pausing is not supported for YouTube jobs; cancel and retry instead.

## Direct files (HTTP/HTTPS)

- HEAD-first probe with a ranged GET fallback; HTML pages are rejected instead of
  being saved as bogus files.
- Bounded, revalidated redirect chains; embedded URL credentials and
  HTTPS-to-HTTP downgrade hops are rejected.
- `Content-Disposition` filename parsing with MIME-aware extensions.
- Range-based resume with ETag/Last-Modified validation and safe restart when the
  server ignores Range.
- Unknown content length, disk-space prechecks, free-space rechecks while
  streaming, a hard ceiling for unknown-length bodies, optional SHA-256
  verification, pause/resume, and conflict-safe output names.
- Completed files receive the Windows Mark-of-the-Web (`Zone.Identifier`) so
  SmartScreen and Office keep their normal protection.
- Loopback, private-network, and link-local targets require explicit per-session
  confirmation bound to the host and its exact resolved addresses. Cloud metadata
  addresses are always denied, and connections are pinned to the validated DNS
  result. Responses with transparent compression are refused.

## BitTorrent

- `.torrent` files (up to 10 MB), v1/v2 info hashes (40 hex, 32 base32, 64 hex,
  or `urn:btih:`/`urn:btmh:` forms), and magnet links. Magnet URIs are parsed
  locally; only the info hash, sanitized display name, and scheme-filtered
  trackers reach the helper.
- A separate libtorrent 2.x helper process speaking JSON-lines over stdio — no
  local web API, no remote access.
- Metadata-only lookups (`default_dont_download`) so a lookup never allocates or
  downloads payload files before setup is confirmed. Lookups do not consume
  download queue slots and retry cleanly on failure or cancellation.
- Torrent metadata is treated as untrusted:
  - bounds-checked bencode parser and file-count/metadata-size limits;
  - per-file path traversal, reserved-name, control-character, and Unicode
    format/bidirectional override checks;
  - tracker URLs validated against private/local hosts and the same address
    policy as HTTP;
  - web seeds and torrent-provided DHT nodes stripped without changing the info
    hash;
  - multi-file torrents must use a single shared top-level folder; symbolic-link
    entries and mixed roots are rejected;
  - private torrents automatically disable DHT/PEX/LSD.
- **Setup before download**: pick files and priorities in a collapsible folder
  tree, choose the destination, set per-torrent download/upload limits (blank
  inherits the global limit, `0` means unlimited), choose a connected-peer cap
  (blank uses the connection-profile default), and decide whether to keep seeding
  after completion.
- **Files tab**: folder tree with search, sort by name/size/priority/progress,
  expand/collapse all, bulk priority actions, per-file progress, and warning
  badges for executable file types. Priorities (skip / low / normal / high) stay
  editable while queued, downloading, paused, verifying, or seeding; changed
  selections are applied with **Apply priorities**.
- **Speed tab**: live per-torrent download/upload graph covering the last three
  minutes, plus current, peak, and average speeds and transfer statistics. A
  session-wide **All torrents · last 3 min** chart sits on the Torrents page.
- **Peers and Trackers tabs**: sortable tables for connected peers (client,
  progress, rates, seeder state) and trackers (status, seeds, peers, next
  announce), plus **Find more peers**.
- **Discovery tab**: DHT/PEX/LSD state, incoming connections, listen port, NAT
  mapping status, DHT node count, and web-seed policy (disabled).
- **Torrents list**: search by title or info hash, filter with
  All / Setup / Active / Seeding / Done, and group entries by state. Queue cards
  show progress context, ETA, download/upload speed, uploaded total, ratio, and
  labelled pause/resume/remove controls.
- **Lifecycle**: pause/resume, **Verify files** (piece recheck), retry, explicit
  **Keep seeding** / **Stop seeding**, and per-torrent transfer limits that can
  be changed live. Seeding never resumes automatically on restart.
- **Remove dialog**: removing a torrent keeps its payload on disk by default. An
  opt-in **Also delete … from disk** checkbox is available for torrents in any
  state that has written data (paused, failed, cancelled, active, completed, or
  seeding). Metadata-only lookups and unstarted setups have nothing to delete.
- Peer connections are filtered against private/local address ranges (including
  IPv4-mapped IPv6, NAT64, 6to4, and Teredo); encryption is always enabled.
- Risky torrent file types are flagged in the UI and receive the Windows
  Mark-of-the-Web when the download completes.

## Queue, persistence, and history

- Configurable concurrency (1–5 downloads) with one-time scheduling (optional
  start time on new jobs).
- Engine-aware queue cards with live progress, speed, ETA, uploaded total, ratio,
  and engine-specific details (video/audio/container, MIME/checksum state, or
  seeds/peers/hash version). Pause/resume, stop, retry, open folder/show file,
  and deterministic workspace cleanup.
- Completion moves files into the chosen destination with conflict-safe names.
  Removing an entry keeps its files on disk; only torrents offer the opt-in
  delete-from-disk checkbox.
- **History** shows terminal jobs with filter counts for All / Files / Videos /
  Torrents and engine-specific status details.
- SQLite persistence through Electron's built-in `node:sqlite`, with automatic
  JSON migration from pre-SQLite releases, schema upgrade backups, corrupt-file
  quarantine, and bounded retention for archived artifacts.
- Cached torrent metadata is removed when its last referencing job is deleted and
  during startup cleanup. Incomplete HTTP and torrent downloads resume on startup
  when **Resume unfinished downloads** is enabled; seeding never does.

## Desktop experience

- Persistent right-side activity queue and a sidebar active-downloads module with
  quick pause/resume/open actions.
- System-aware **System / Light / Dark** themes with a quick sidebar toggle.
  Light mode offers four selectable palettes — **Prism** (porcelain and pastel),
  **Ember** (warm ivory and espresso), **Citrus** (lemon and leaf green), and
  **Velvet** (paper and flat colour blocks). Dark mode keeps its own dedicated
  palette; the light-theme picker is hidden while dark is active.
- **Settings** saves automatically and covers:
  - **Downloads** — download folder, concurrent downloads (1–5), parallel
    connections (1–16), and maximum download speed (Unlimited, presets from
    512 KB/s to 50 MB/s, or a custom value in MB/s applied to new downloads).
  - **Torrents** — connection profile (Balanced 50/200, High 100/500, Maximum
    200/1,000 peers per torrent/total), maximum upload speed, router port mapping
    (NAT-PMP then UPnP), keep seeding by default, and resume unfinished downloads.
  - **Appearance** — theme mode and light palette picker.
  - **Runtime dependencies** — yt-dlp, FFmpeg, ffprobe, and torrent helper status
    with versions, source, a **Recheck** action, and **Open log folder**.
  - **About** — version, platform, build type, quality policy, and **Check for
    updates** (opens the GitHub releases page; there is no auto-update).
- Keyboard-accessible controls, visible focus rings, reduced-motion support, and
  status cues that do not rely on color alone.
- Local logs are rotated at 5 MB and redact token/secret/password/cookie/
  authorization/api-key values.

## Limits and non-features

- Windows x64 packaging is the supported release target for now. macOS/Linux
  builds require platform-specific packaging and signing.
- No playlists, channels, live streams, cookies, credentials, authenticated
  downloads, proxy configuration, DRM circumvention, paywall/geo bypass, or
  torrent search/indexing.
- Magnet links are parsed locally. Display names are sanitized and never used as
  filesystem paths; embedded trackers are scheme-filtered and then rejected by
  the helper if they resolve to private or local hosts.
- No telemetry; logs stay local with sensitive keys redacted.
- Builds are currently unsigned previews (see
  [the release process](release-process.md)).
