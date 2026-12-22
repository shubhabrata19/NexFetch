# Security Policy

## Supported versions

NexFetch is a desktop application. Security fixes are issued for the latest
released minor version.

| Version | Supported |
| ------- | --------- |
| 0.9.x   | Yes       |
| < 0.9   | No        |

## Reporting a vulnerability

Please report vulnerabilities privately through **GitHub's private vulnerability
reporting**: open the repository's **Security** tab and choose **Report a
vulnerability**. Do not open a public issue for a suspected vulnerability.

Include as much of the following as you can:

- Affected version and platform (Windows/macOS/Linux, architecture).
- A description of the issue and the security impact.
- Reproduction steps or a proof of concept.
- Any relevant logs with personal paths and URLs removed.

You can expect an initial acknowledgement on a best-effort basis, usually within
five business days. This is a personal open-source project, so no formal service
level agreement is offered. Please give reasonable time for a fix before public
disclosure; coordinated disclosure is appreciated.

## Scope

In scope:

- The Electron main process, preload bridge, renderer, and IPC surface.
- The HTTP, YouTube, and BitTorrent engine adapters.
- The bundled torrent helper (`tools/torrent-helper`).
- Build, packaging, and binary-verification scripts in this repository.
- Vulnerabilities in how NexFetch handles untrusted input such as URLs,
  `Content-Disposition` filenames, torrent metadata, and clipboard contents.

Out of scope:

- Vulnerabilities in third-party projects (yt-dlp, FFmpeg, libtorrent,
  Electron). Report those upstream; we will update pinned versions when fixes
  are available.
- Issues that require physical access, a compromised operating system, local
  administrator privileges, or the ability to modify the user's own profile and
  database files.
- Social engineering, spam, or denial-of-service against third-party services.
- Copyright or terms-of-service complaints. See "Responsible use" in the
  README.

## Threat model

NexFetch is a local-only desktop application:

- No accounts, telemetry, analytics, or cloud backend.
- The renderer runs sandboxed with context isolation and no Node.js access.
  Packaged builds serve it from the privileged `app://nexfetch` scheme with a
  strict Content-Security-Policy delivered through both a built-in meta tag and
  the protocol response header. Electron fuses disable `ELECTRON_RUN_AS_NODE`,
  `NODE_OPTIONS`, CLI inspector arguments, and extra `file://` privileges,
  require `app.asar`, and enable embedded ASAR integrity validation and cookie
  encryption. Release CI verifies the fuse wire.
- The main process treats renderer messages, remote URLs, HTTP headers,
  BitTorrent metadata, and magnet URIs as untrusted input.
- Pinned media tools (yt-dlp, FFmpeg, ffprobe) are SHA-256 verified against
  `resources/binaries.manifest.json`; a modified binary is refused. The locally
  built torrent helper is built from a hash-locked Python requirements file with
  a fresh-build stamp, verified by `scripts/before-pack.cjs` before being pinned
  into a generated manifest, and is spawned only through the same verified
  `DependencyService` resolution path. Packaged builds require every bundled
  binary to be pinned and verified, and never fall back to PATH or development
  overrides. Source checkouts may still run locally built or development-provided
  tools.
- Folder and `.torrent` inputs come from native pickers (or match the configured
  download directory / existing jobs). Arbitrary renderer-supplied paths, device
  namespaces, and unapproved UNC paths are rejected.
- Downloads are confined to a user-selected destination and output paths are
  re-validated before use. Finalized direct files receive the Windows
  Mark-of-the-Web (`Zone.Identifier`); torrent payloads with risky extensions
  (executables, scripts, installers, macro-enabled documents, disk images) are
  flagged in the UI and receive it as well. Marking is best-effort and does not
  replace normal caution when opening downloaded files. Multi-file torrent
  payloads must share a single top-level folder; symbolic-link entries are
  rejected and torrent paths reject traversal, reserved names, control
  characters, and Unicode format/bidirectional overrides.
- HTTP requests to loopback, private, link-local/metadata, IPv4-mapped, and
  IPv6 transition addresses require explicit confirmation bound to the host and
  its exact resolved address set; cloud metadata addresses are always denied.
  Every redirect hop is re-validated, HTTPS-to-HTTP downgrade hops are rejected,
  compressed bodies are refused, response sizes are bounded, and the connection
  is pinned to the resolved addresses. Torrent trackers and peers use the same
  non-public address policy plus the libtorrent IP filter (including IPv4-mapped
  IPv6).
- App-owned data files use owner-only permissions on POSIX; cached torrent
  metadata is purged when its last job is removed and at startup; migration and
  corruption artifacts are pruned on a bounded retention window.
- Torrent helper output is runtime-validated before use. Child processes are
  spawned without a shell and with a restricted environment.

## Safe harbor

Good-faith security research that follows this policy is welcome. We will not
pursue legal action for accidental, good-faith violations of this policy,
provided you do not access data that is not yours, do not degrade other users'
experience, and report findings privately.

## Maintainer repository settings

These GitHub settings complement the workflows in this repository and should
stay enabled:

- Private vulnerability reporting (Security tab).
- Secret scanning and push protection.
- Dependabot alerts and security updates, plus the scheduled update configs in
  `.github/dependabot.yml`.
- CodeQL analysis from `.github/workflows/codeql.yml` and the CI checks from
  `.github/workflows/ci.yml`.
- Branch protection on `main`: required CI and CodeQL checks, at least one
  review, no force pushes.
- The unsigned-preview policy in `docs/release-process.md`; unsigned builds are
  published as normal releases titled "unsigned preview" with the warning in the
  notes, until code signing and notarization are available.
- GitHub Actions are pinned by commit SHA. Update them through reviewed
  Dependabot pull requests, not floating tags.
- Release tags must point to a commit reachable from `main`; the release
  workflow publishes build provenance attestations for the installer and
  checksum file, and CI plus the release workflow fail on high/critical
  dependency advisories (`npm audit --audit-level=high`).
