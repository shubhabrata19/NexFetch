#!/usr/bin/env python3
"""NexFetch BitTorrent helper.

A deliberately small JSON-lines process around libtorrent. Electron owns the
queue, persistence, and user interface; this process only speaks BitTorrent.

Protocol
--------
Requests (stdin, one JSON object per line):
    {"id": "...", "method": "torrent.inspect", "params": {...}}

Responses (stdout, one JSON object per line):
    {"id": "...", "ok": true, "data": {...}}
    {"id": "...", "ok": false, "error": {"code": "...", "message": "..."}}

Events (stdout):
    {"event": "torrent.update", "data": {...}}
"""

from __future__ import annotations

import base64
import binascii
import ipaddress
import json
import os
import re
import shutil
import socket
import sys
import tempfile
import threading
import time
import unicodedata
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple
from urllib.parse import urlparse

# Windows defaults to the active code page for pipes, which turns non-ASCII
# progress messages into replacement characters. The Electron side reads UTF-8.
if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

try:
    import libtorrent as lt
except Exception as exc:  # pragma: no cover - surfaced to the desktop app
    sys.stderr.write(f"libtorrent import failed: {exc}\n")
    sys.exit(1)


MAX_TORRENT_BYTES = 10 * 1024 * 1024
MAX_FILES = 20_000
MAX_PEERS_REPORTED = 120
UPDATE_INTERVAL_SECONDS = 0.75
RESOLVE_TIMEOUT_SECONDS = 180
MAX_BENCODE_DEPTH = 64
EXECUTABLE_EXTENSIONS = {
    ".exe",
    ".msi",
    ".bat",
    ".cmd",
    ".com",
    ".scr",
    ".pif",
    ".cpl",
    ".jar",
    ".ps1",
    ".vbs",
    ".js",
    ".hta",
    ".wsf",
    ".wsh",
    ".msc",
    ".lnk",
    ".url",
    ".reg",
    ".dll",
    ".chm",
    ".docm",
    ".dotm",
    ".xlsm",
    ".xltm",
    ".pptm",
    ".potm",
    ".ppam",
    ".xlam",
    ".iso",
    ".img",
    ".vhd",
    ".vhdx",
}
WINDOWS_RESERVED_NAMES = {
    "con",
    "prn",
    "aux",
    "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
}
PRIVATE_NETWORKS = [
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.0.0.0/24"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("198.18.0.0/15"),
    ipaddress.ip_network("224.0.0.0/4"),
    ipaddress.ip_network("240.0.0.0/4"),
    ipaddress.ip_network("::/128"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("::ffff:0:0/96"),
    ipaddress.ip_network("64:ff9b::/96"),
    ipaddress.ip_network("64:ff9b:1::/48"),
    ipaddress.ip_network("2001:db8::/32"),
    ipaddress.ip_network("2002::/16"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("ff00::/8"),
]

CONNECTION_PROFILES = {
    "balanced": {"connections": 200, "per_torrent": 50, "speed": 20},
    "high": {"connections": 500, "per_torrent": 100, "speed": 40},
    "maximum": {"connections": 1000, "per_torrent": 200, "speed": 80},
}


class HelperError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


_write_lock = threading.Lock()


def emit(payload: Dict[str, Any]) -> None:
    line = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    with _write_lock:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def emit_event(name: str, data: Dict[str, Any]) -> None:
    emit({"event": name, "data": data})


def error_response(request_id: Any, code: str, message: str) -> None:
    emit({"id": request_id, "ok": False, "error": {"code": code, "message": message}})


def ok_response(request_id: Any, data: Any) -> None:
    emit({"id": request_id, "ok": True, "data": data})


def as_int(value: Any, default: Optional[int] = None) -> Optional[int]:
    if isinstance(value, bool):
        return default
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return default


def as_bool(value: Any, default: bool = False) -> bool:
    return value if isinstance(value, bool) else default


def strip_unsafe_unicode(value: str) -> str:
    """Remove control characters (C0/DEL/C1) and Unicode format characters
    such as bidirectional overrides from untrusted display/storage text."""
    return "".join(
        character
        for character in value
        if unicodedata.category(character) not in {"Cc", "Cf"}
    )


def clean_text(value: Optional[str], limit: int = 300) -> Optional[str]:
    if not isinstance(value, str):
        return None
    text = strip_unsafe_unicode(value).strip()
    return text[:limit] if text else None


def peer_client_name(value: Any) -> str:
    if isinstance(value, bytes):
        text = value.decode("utf-8", "replace")
    else:
        text = str(value or "")
    # libtorrent may expose bytes, and some paths stringify them as b'...'.
    if text.startswith("b'") and text.endswith("'"):
        text = text[2:-1]
    text = re.sub(r"\\x[0-9a-fA-F]{2}", "", text)
    text = "".join(character for character in text if character.isprintable())
    text = text.strip()
    return text[:80] or "Unknown"


def is_private_address(value: str) -> bool:
    """Return True when ``value`` is not a public, globally routable address.

    Fails closed for unparseable input. IPv4-mapped IPv6 addresses are
    unwrapped before classification so ``::ffff:127.0.0.1`` cannot be used to
    reach loopback/LAN services, and traffic that embeds an IPv4 destination
    in an IPv6 transition prefix is treated as non-public.
    """
    try:
        address = ipaddress.ip_address(value.strip().strip("[]"))
    except ValueError:
        return True
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped is not None:
            return is_private_address(str(address.ipv4_mapped))
        if address.sixtofour is not None or address.teredo is not None:
            return True
    if any(address in network for network in PRIVATE_NETWORKS):
        return True
    return not (
        address.is_global
        and not address.is_private
        and not address.is_loopback
        and not address.is_link_local
        and not address.is_multicast
        and not address.is_reserved
        and not address.is_unspecified
    )


def validate_remote_host(hostname: str) -> bool:
    host = hostname.strip().strip("[]").lower()
    if not host:
        return False
    if host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        return False
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        return not is_private_address(host)
    try:
        addresses = {
            entry[4][0]
            for entry in socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
        }
    except OSError:
        # Fail closed: an unresolvable tracker is never contacted.
        return False
    if not addresses:
        return False
    return not any(is_private_address(address) for address in addresses)


def validate_tracker_url(value: str) -> Tuple[bool, Optional[str]]:
    try:
        parsed = urlparse(value)
    except ValueError:
        return False, "invalid tracker URL"
    if parsed.scheme not in {"http", "https", "udp"}:
        return False, "unsupported tracker scheme"
    if not parsed.hostname:
        return False, "tracker URL has no host"
    if parsed.username is not None or parsed.password is not None:
        return False, "tracker URL must not include credentials"
    if not validate_remote_host(parsed.hostname):
        return False, "tracker points at a private or local host"
    return True, None


class BencodeError(Exception):
    pass


def bdecode(data: bytes) -> Any:
    def parse(index: int, depth: int) -> Tuple[Any, int]:
        if depth > MAX_BENCODE_DEPTH:
            raise BencodeError("bencode nesting is too deep")
        if index >= len(data):
            raise BencodeError("unexpected end of bencode data")
        marker = data[index : index + 1]
        if marker == b"i":
            end = data.find(b"e", index + 1)
            if end == -1:
                raise BencodeError("unterminated bencode integer")
            text = data[index + 1 : end]
            if not re.fullmatch(rb"-?(0|[1-9][0-9]*)", text):
                raise BencodeError("invalid bencode integer")
            return int(text), end + 1
        if marker == b"l":
            items: List[Any] = []
            cursor = index + 1
            while cursor < len(data) and data[cursor : cursor + 1] != b"e":
                item, cursor = parse(cursor, depth + 1)
                items.append(item)
            if cursor >= len(data):
                raise BencodeError("unterminated bencode list")
            return items, cursor + 1
        if marker == b"d":
            result: Dict[bytes, Any] = {}
            cursor = index + 1
            while cursor < len(data) and data[cursor : cursor + 1] != b"e":
                key, cursor = parse(cursor, depth + 1)
                if not isinstance(key, bytes):
                    raise BencodeError("bencode dictionary key is not a byte string")
                if key in result:
                    raise BencodeError("duplicate bencode dictionary key")
                value, cursor = parse(cursor, depth + 1)
                result[key] = value
            if cursor >= len(data):
                raise BencodeError("unterminated bencode dictionary")
            return result, cursor + 1
        if marker.isdigit():
            colon = data.find(b":", index)
            if colon == -1:
                raise BencodeError("invalid bencode string length")
            length_text = data[index:colon]
            if not re.fullmatch(rb"0|[1-9][0-9]*", length_text):
                raise BencodeError("invalid bencode string length")
            length = int(length_text)
            start = colon + 1
            end = start + length
            if end > len(data):
                raise BencodeError("bencode string exceeds the file")
            return data[start:end], end
        raise BencodeError("invalid bencode value")

    value, cursor = parse(0, 0)
    if cursor != len(data):
        raise BencodeError("trailing data after bencode value")
    return value


def bencode(value: Any) -> bytes:
    if isinstance(value, bytes):
        return str(len(value)).encode("ascii") + b":" + value
    if isinstance(value, str):
        return bencode(value.encode("utf-8"))
    if isinstance(value, bool):
        return bencode(int(value))
    if isinstance(value, int):
        return b"i" + str(value).encode("ascii") + b"e"
    if isinstance(value, list):
        return b"l" + b"".join(bencode(item) for item in value) + b"e"
    if isinstance(value, dict):
        encoded_items = []
        for key, item in value.items():
            if isinstance(key, str):
                key = key.encode("utf-8")
            if not isinstance(key, bytes):
                raise BencodeError("bencode dictionary key must be bytes")
            encoded_items.append((key, bencode(key) + bencode(item)))
        encoded_items.sort(key=lambda entry: entry[0])
        return b"d" + b"".join(encoded for _key, encoded in encoded_items) + b"e"
    raise BencodeError("unsupported bencode value")


def tracker_url_safe(value: bytes) -> bool:
    try:
        url = value.decode("utf-8")
    except UnicodeDecodeError:
        return False
    valid, _reason = validate_tracker_url(url)
    return valid


def sanitize_torrent_bytes(raw: bytes) -> bytes:
    decoded = bdecode(raw)
    if not isinstance(decoded, dict):
        raise BencodeError("torrent root is not a dictionary")

    # Web seeds are never used.
    decoded.pop(b"url-list", None)
    decoded.pop(b"httpseeds", None)
    # Torrent-provided DHT nodes are unnecessary and can target local services.
    decoded.pop(b"nodes", None)

    announce = decoded.get(b"announce")
    if isinstance(announce, bytes) and not tracker_url_safe(announce):
        decoded.pop(b"announce", None)

    announce_list = decoded.get(b"announce-list")
    if isinstance(announce_list, list):
        tiers: List[List[bytes]] = []
        for tier in announce_list:
            if not isinstance(tier, list):
                continue
            safe = [
                url
                for url in tier
                if isinstance(url, bytes) and tracker_url_safe(url)
            ]
            if safe:
                tiers.append(safe)
        if tiers:
            decoded[b"announce-list"] = tiers
        else:
            decoded.pop(b"announce-list", None)

    return bencode(decoded)


def sanitize_torrent_file(source_path: str, output_path: str) -> Any:
    try:
        with open(source_path, "rb") as source:
            raw = source.read(MAX_TORRENT_BYTES + 1)
    except OSError:
        raise HelperError("TORRENT_INVALID", "The torrent file could not be read.")
    if len(raw) <= 0 or len(raw) > MAX_TORRENT_BYTES:
        raise HelperError("TORRENT_INVALID", "The torrent file is empty or too large.")
    try:
        safe_bytes = sanitize_torrent_bytes(raw)
    except BencodeError:
        raise HelperError("TORRENT_INVALID", "This file is not a valid .torrent file.")

    try:
        original = safe_torrent_info(source_path)
        with open(output_path, "wb") as output:
            output.write(safe_bytes)
        sanitized = safe_torrent_info(output_path)
        if torrent_hash_info(original) != torrent_hash_info(sanitized):
            raise HelperError(
                "TORRENT_UNSAFE",
                "The torrent metadata could not be sanitized without changing its identity.",
            )
        return sanitized
    except Exception:
        try:
            os.remove(output_path)
        except OSError:
            pass
        raise


def write_sanitized_metadata(ti: Any, output_path: str) -> Any:
    """Writes a sanitized .torrent generated from an in-memory torrent_info.

    Path safety, file count, and tracker filtering are enforced by the same
    checks used for .torrent files, and the info hash must remain identical.
    Returns the reloaded, validated torrent_info. Never leaves a partial file.
    """
    try:
        raw = lt.bencode(lt.create_torrent(ti).generate())
    except Exception:
        raise HelperError("TORRENT_INVALID", "The torrent metadata could not be generated.")
    try:
        safe_bytes = sanitize_torrent_bytes(raw)
    except BencodeError:
        raise HelperError("TORRENT_INVALID", "The torrent metadata is not valid.")

    temp_path = f"{output_path}.{os.getpid()}.tmp"
    try:
        parent = os.path.dirname(output_path)
        if parent:
            os.makedirs(parent, exist_ok=True)
        original_hash = torrent_hash_info(ti)
        with open(temp_path, "wb") as output:
            output.write(safe_bytes)
        sanitized = safe_torrent_info(temp_path)
        if torrent_hash_info(sanitized) != original_hash:
            raise HelperError(
                "TORRENT_UNSAFE",
                "The torrent metadata could not be sanitized without changing its identity.",
            )
        os.replace(temp_path, output_path)
        return sanitized
    except Exception:
        try:
            os.remove(temp_path)
        except OSError:
            pass
        raise


def build_ip_filter() -> Any:
    ip_filter = lt.ip_filter()
    for network in PRIVATE_NETWORKS:
        ip_filter.add_rule(str(network.network_address), str(network.broadcast_address), 1)
    return ip_filter


def safe_path(path: str) -> bool:
    if not path or "\x00" in path:
        return False
    normalized = path.replace("\\", "/")
    if normalized.startswith("/") or re.match(r"^[a-zA-Z]:", normalized):
        return False
    if len(normalized) > 1024:
        return False
    for segment in normalized.split("/"):
        if segment in {"", ".", ".."}:
            return False
        if len(segment) > 255:
            return False
        if any(character in segment for character in '<>:"|?*'):
            return False
        if any(
            unicodedata.category(character) in {"Cc", "Cf"}
            for character in segment
        ):
            return False
        if segment.rstrip(" .") != segment:
            return False
        if segment.lower() in WINDOWS_RESERVED_NAMES:
            return False
        if segment.lower().split(".")[0] in WINDOWS_RESERVED_NAMES:
            return False
    return True


def validate_request_path(value: Any, label: str, suffix: Optional[str] = None) -> str:
    if not isinstance(value, str) or not value.strip():
        raise HelperError("INVALID_REQUEST", f"A valid {label} path is required.")
    path = value.strip()
    if "\x00" in path or path.startswith("\\\\?\\") or path.startswith("\\\\.\\"):
        raise HelperError("INVALID_REQUEST", f"The {label} path is invalid.")
    resolved = Path(path)
    if not resolved.is_absolute():
        raise HelperError("INVALID_REQUEST", f"The {label} path must be absolute.")
    if suffix is not None and not str(resolved).lower().endswith(suffix):
        raise HelperError("INVALID_REQUEST", f"The {label} must end with {suffix}.")
    return str(resolved)


def safe_metadata_path(path: Any) -> str:
    validated = Path(validate_request_path(path, "torrent metadata", ".torrent"))
    target = validated.resolve()
    parent = target.parent
    parent.mkdir(parents=True, exist_ok=True)
    return str(target)


def hashes_info(hashes: Any) -> Tuple[str, int]:
    if hashes.has_v1():
        return hashes.v1.to_string().hex(), 1
    if hashes.has_v2():
        return hashes.v2.to_string().hex(), 2
    raise HelperError("TORRENT_INVALID", "The torrent has no usable info hash.")


def torrent_hash_info(ti: Any) -> Tuple[str, int]:
    return hashes_info(ti.info_hashes())


def handle_hash_info(handle: Any) -> Tuple[str, int]:
    """Uses info_hash_t so hybrid/v2 handles report the same hash we register.

    torrent_handle.info_hash() returns a truncated v2 hash for hybrid and
    v2-only torrents, while previews and add() use the full v1/v2 hash.
    """
    return hashes_info(handle.info_hashes())


def validate_torrent_entries(entries: Iterable[Any]) -> None:
    """Validate every file entry and require a single shared top-level folder.

    libtorrent normally prefixes every entry with the sanitized torrent name.
    Keeping this invariant explicit means a future libtorrent change (or a
    malformed metadata shape) cannot introduce multiple roots that would escape
    the save root derived by the desktop app. Symbolic link entries are
    rejected because their targets are not covered by ``safe_path``.
    """
    roots = set()
    for entry in entries:
        if not safe_path(entry.path):
            raise HelperError("TORRENT_UNSAFE", f"Unsafe file path in torrent: {entry.path}")
        if getattr(entry, "symlink_attribute", False):
            raise HelperError("TORRENT_UNSAFE", "The torrent contains a symbolic link entry.")
        normalized = entry.path.replace("\\", "/")
        root = normalized.split("/", 1)[0].casefold()
        roots.add(root)
    if len(roots) > 1:
        raise HelperError(
            "TORRENT_UNSAFE",
            "The torrent contains files outside a single top-level folder.",
        )


def safe_torrent_info(path: str) -> Any:
    try:
        size = os.path.getsize(path)
    except OSError:
        raise HelperError("TORRENT_INVALID", "The torrent file could not be read.")
    if size <= 0 or size > MAX_TORRENT_BYTES:
        raise HelperError("TORRENT_INVALID", "The torrent file is empty or too large.")
    try:
        ti = lt.torrent_info(path)
    except Exception:
        raise HelperError("TORRENT_INVALID", "This file is not a valid .torrent file.")
    if not ti.is_valid():
        raise HelperError("TORRENT_INVALID", "This file is not a valid .torrent file.")
    if ti.num_files() <= 0:
        raise HelperError("TORRENT_INVALID", "The torrent contains no files.")
    if ti.num_files() > MAX_FILES:
        raise HelperError("TORRENT_UNSAFE", "The torrent contains too many files.")
    validate_torrent_entries(ti.files())
    return ti


def file_entries(
    ti: Any, priorities: Optional[List[int]] = None
) -> List[Dict[str, Any]]:
    entries: List[Dict[str, Any]] = []
    for index, entry in enumerate(ti.files()):
        normalized = entry.path.replace("\\", "/")
        name = normalized.rsplit("/", 1)[-1]
        extension = os.path.splitext(name)[1].lower()
        priority = (
            priorities[index]
            if priorities is not None and index < len(priorities)
            else DEFAULT_FILE_PRIORITY
        )
        entries.append(
            {
                "index": index,
                "path": normalized,
                "name": name,
                "sizeBytes": int(entry.size),
                "selected": priority > 0,
                "priority": priority,
                "executable": extension in EXECUTABLE_EXTENSIONS,
                "downloadedBytes": None,
            }
        )
    return entries


def tracker_entries(ti: Any) -> List[Dict[str, Any]]:
    trackers: List[Dict[str, Any]] = []
    for tracker in ti.trackers():
        url = getattr(tracker, "url", "")
        tier = int(getattr(tracker, "tier", 0) or 0)
        trackers.append(
            {
                "url": url,
                "tier": tier,
                "status": "unknown",
                "message": None,
                "seeds": None,
                "peers": None,
                "nextAnnounceSeconds": None,
            }
        )
    return trackers


def preview_from_ti(ti: Any, source_kind: str) -> Dict[str, Any]:
    info_hash, version = torrent_hash_info(ti)
    trackers = []
    for tracker in tracker_entries(ti):
        valid, reason = validate_tracker_url(tracker["url"])
        if valid:
            trackers.append(tracker)
            continue
        # Unsupported schemes (for example wss://) are ignored. A tracker that
        # points at a local/private target is rejected outright.
        if reason == "tracker points at a private or local host":
            raise HelperError(
                "TORRENT_UNSAFE",
                "Refusing a torrent with a tracker on a private or local host.",
            )
    creation_date = int(ti.creation_date() or 0)
    web_seeds = list(ti.web_seeds()) if hasattr(ti, "web_seeds") else []
    return {
        "title": clean_text(ti.name(), 300) or "Untitled torrent",
        "totalBytes": int(ti.total_size()),
        "files": file_entries(ti),
        "fileCount": int(ti.num_files()),
        "infoHash": info_hash,
        "hashVersion": version,
        "isPrivate": bool(ti.priv()),
        "trackers": trackers,
        "sourceKind": source_kind,
        "createdAt": (
            time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(creation_date))
            if creation_date > 0
            else None
        ),
        "createdBy": clean_text(ti.creator(), 160),
        "comment": clean_text(ti.comment(), 500),
        "webSeedCount": len(web_seeds),
    }


def state_name(state: Any) -> str:
    mapping = {
        int(lt.torrent_status.states.queued_for_checking): "queued",
        int(lt.torrent_status.states.checking_files): "checking",
        int(lt.torrent_status.states.downloading_metadata): "resolving",
        int(lt.torrent_status.states.downloading): "downloading",
        int(lt.torrent_status.states.finished): "completed",
        int(lt.torrent_status.states.seeding): "seeding",
        int(lt.torrent_status.states.allocating): "allocating",
        int(lt.torrent_status.states.checking_resume_data): "checking",
    }
    return mapping.get(int(state), "unknown")


def peer_entries(handle: Any) -> List[Dict[str, Any]]:
    peers: List[Dict[str, Any]] = []
    try:
        for peer in handle.get_peer_info()[:MAX_PEERS_REPORTED]:
            ip_value = getattr(peer, "ip", "")
            if isinstance(ip_value, tuple):
                address = str(ip_value[0]) if ip_value else "unknown"
            else:
                address = str(ip_value)
            flags = []
            for name in ("seed", "upload_only", "utp_socket", "rc4_encrypted", "plaintext_encrypted"):
                if getattr(peer, name, False):
                    flags.append(name)
            peers.append(
                {
                    "address": address,
                    "client": peer_client_name(getattr(peer, "client", "")),
                    "progress": float(getattr(peer, "progress", 0.0) or 0.0),
                    "downloadRateBytesPerSecond": int(getattr(peer, "down_speed", 0) or 0),
                    "uploadRateBytesPerSecond": int(getattr(peer, "up_speed", 0) or 0),
                    "seed": bool(getattr(peer, "seed", False)),
                    "flags": ", ".join(flags),
                }
            )
    except Exception:
        pass
    return peers


def tracker_status(handle: Any) -> List[Dict[str, Any]]:
    trackers: List[Dict[str, Any]] = []
    try:
        for tracker in handle.trackers():
            url = str(getattr(tracker, "url", ""))
            if not url:
                continue
            message = clean_text(str(getattr(tracker, "message", "")), 200)
            fails = int(getattr(tracker, "fails", 0) or 0)
            working = bool(getattr(tracker, "is_working", False))
            trackers.append(
                {
                    "url": url,
                    "tier": int(getattr(tracker, "tier", 0) or 0),
                    "status": "working" if working else ("error" if fails > 0 or message else "unknown"),
                    "message": message,
                    "seeds": (
                        int(tracker.scrape_complete)
                        if int(getattr(tracker, "scrape_complete", -1) or -1) >= 0
                        else None
                    ),
                    "peers": (
                        int(tracker.scrape_incomplete)
                        if int(getattr(tracker, "scrape_incomplete", -1) or -1) >= 0
                        else None
                    ),
                    "nextAnnounceSeconds": max(
                        0, int(getattr(tracker, "next_announce_in", 0) or 0)
                    ),
                }
            )
    except Exception:
        pass
    return trackers


class TorrentRuntime:
    def __init__(self, handle: Any, metadata_path: str, title: str, options: Dict[str, Any]) -> None:
        self.handle = handle
        self.metadata_path = metadata_path
        self.title = title
        self.options = options
        self.started_at = time.time()
        self.completed_at: Optional[float] = None
        self.completed_emitted = False
        self.seeding = False
        self.stopped = False
        self.last_state = ""
        self.download_limit = as_int(options.get("downloadLimitBytesPerSecond"), 0) or 0
        self.upload_limit = as_int(options.get("uploadLimitBytesPerSecond"), 0) or 0
        self.max_connections_override = max(
            0, min(1000, as_int(options.get("maxConnections"), 0) or 0)
        )
        self.seed_after_complete = as_bool(options.get("seedAfterComplete"), False)
        self.priorities: List[int] = as_priority_list(options.get("filePriorities"))
        self.trackers: List[Dict[str, Any]] = []


FILE_PRIORITY_VALUES = {0, 1, 4, 7}
DEFAULT_FILE_PRIORITY = 4


def as_priority_list(value: Any) -> List[int]:
    result: List[int] = []
    if not isinstance(value, list):
        return result
    for item in value:
        number = as_int(item)
        if number in FILE_PRIORITY_VALUES:
            result.append(number)
    return result


def normalize_file_priorities(value: Any, num_files: int) -> List[int]:
    raw = as_priority_list(value)
    priorities: List[int] = []
    for index in range(num_files):
        number = raw[index] if index < len(raw) else DEFAULT_FILE_PRIORITY
        priorities.append(number)
    return priorities


def priorities_from_indices(value: Any, num_files: int) -> List[int]:
    indices = set(as_int_list(value))
    if not indices:
        return [DEFAULT_FILE_PRIORITY for _ in range(num_files)]
    return [
        DEFAULT_FILE_PRIORITY if index in indices else 0 for index in range(num_files)
    ]


def as_int_list(value: Any) -> List[int]:
    if not isinstance(value, list):
        return []
    result: List[int] = []
    for item in value:
        number = as_int(item)
        if number is not None and 0 <= number <= 50_000:
            result.append(number)
    return sorted(set(result))


class Session:
    def __init__(self) -> None:
        self.session: Optional[Any] = None
        self.settings: Dict[str, Any] = {}
        self.torrents: Dict[str, TorrentRuntime] = {}
        self.resolves: Dict[str, Dict[str, Any]] = {}
        self.lock = threading.RLock()
        self.stopping = False
        self.nat_status: Optional[str] = None
        self.dht_running = False

    def ensure_session(self, options: Dict[str, Any]) -> Any:
        if self.session is not None:
            return self.session

        profile_name = options.get("connectionProfile", "high")
        if profile_name not in CONNECTION_PROFILES:
            profile_name = "high"
        profile = CONNECTION_PROFILES[profile_name]
        nat_mapping = as_bool(options.get("natMapping"), True)

        settings = {
            "listen_interfaces": "0.0.0.0:0,[::]:0",
            "enable_dht": True,
            "enable_lsd": True,
            "enable_upnp": nat_mapping,
            "enable_natpmp": nat_mapping,
            "ban_web_seeds": True,
            "alert_mask": 0x7FFFFFFF,
            "connections_limit": profile["connections"],
            "connection_speed": profile["speed"],
            "active_limit": 50,
            "active_downloads": 25,
            "active_seeds": 25,
            "allow_multiple_connections_per_ip": False,
            "no_connect_privileged_ports": True,
            "apply_filter_to_dht": True,
            "out_enc_policy": lt.enc_policy.enabled,
            "in_enc_policy": lt.enc_policy.enabled,
            "allowed_enc_level": lt.enc_level.both,
            "announce_to_all_tiers": True,
            "announce_to_all_trackers": True,
            "dht_bootstrap_nodes": (
                "router.bittorrent.com:6881,"
                "router.utorrent.com:6881,"
                "dht.transmissionbt.com:6881,"
                "dht.libtorrent.org:25401,"
                "dht.aelitis.com:6881"
            ),
        }

        try:
            self.session = lt.session(settings)
        except Exception as exc:
            sys.stderr.write(f"libtorrent session start failed: {exc}\n")
            raise HelperError("TORRENT_UNAVAILABLE", "The torrent engine could not start.")

        try:
            self.session.set_ip_filter(build_ip_filter())
        except Exception:
            pass

        try:
            self.session.start_dht()
            self.session.start_lsd()
            if nat_mapping:
                self.session.start_natpmp()
                self.session.start_upnp()
            self.dht_running = True
        except Exception:
            pass

        self.settings = {
            "profile": profile_name,
            "natMapping": nat_mapping,
            "perTorrentConnections": profile["per_torrent"],
            "listenPort": self.session.listen_port(),
        }
        emit_event(
            "session.ready",
            {
                "listenPort": self.settings["listenPort"],
                "profile": profile_name,
                "natMapping": nat_mapping,
            },
        )
        return self.session

    def configure(self, options: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            session = self.ensure_session(options)
            profile_name = options.get("connectionProfile", self.settings.get("profile", "high"))
            if profile_name not in CONNECTION_PROFILES:
                profile_name = "high"
            profile = CONNECTION_PROFILES[profile_name]
            nat_mapping = as_bool(
                options.get("natMapping"), bool(self.settings.get("natMapping", True))
            )
            try:
                session.set_max_connections(profile["connections"])
            except Exception:
                pass
            try:
                if nat_mapping:
                    session.start_natpmp()
                    session.start_upnp()
                else:
                    session.stop_natpmp()
                    session.stop_upnp()
                    self.nat_status = "disabled"
            except Exception:
                pass
            self.settings["profile"] = profile_name
            self.settings["natMapping"] = nat_mapping
            self.settings["perTorrentConnections"] = profile["per_torrent"]
            download_limit = as_int(options.get("downloadLimitBytesPerSecond"), 0) or 0
            upload_limit = as_int(options.get("uploadLimitBytesPerSecond"), 0) or 0
            try:
                session.set_download_rate_limit(download_limit)
                session.set_upload_rate_limit(upload_limit)
            except Exception:
                pass
            status = session.status()
            return {
                "listenPort": session.listen_port(),
                "dhtNodes": int(status.dht_nodes),
                "profile": self.settings.get("profile"),
                "natMapping": self.settings.get("natMapping"),
            }

    def inspect(self, path: Any, output_path: Optional[str] = None) -> Dict[str, Any]:
        source_path = validate_request_path(path, "torrent file", ".torrent")
        with self.lock:
            if output_path:
                safe_output = validate_request_path(output_path, "sanitized torrent output", ".torrent")
                ti = sanitize_torrent_file(source_path, safe_output)
                from_path = safe_output
            else:
                ti = safe_torrent_info(source_path)
                from_path = source_path
            preview = preview_from_ti(ti, "file")
            return {**preview, "metadataPath": from_path}

    def resolve_start(self, params: Dict[str, Any]) -> Dict[str, Any]:
        request_id = str(params.get("requestId", ""))
        if not request_id:
            raise HelperError("INVALID_REQUEST", "A resolve request ID is required.")
        info_hash = str(params.get("infoHash", "")).strip().lower()
        version = as_int(params.get("hashVersion"), 1)
        metadata_path = safe_metadata_path(params.get("metadataPath"))
        source_kind = params.get("sourceKind", "infohash")
        if source_kind not in {"infohash", "magnet"}:
            source_kind = "infohash"

        trackers: List[str] = []
        raw_trackers = params.get("trackers")
        if isinstance(raw_trackers, list):
            seen_trackers = set()
            for value in raw_trackers:
                if not isinstance(value, str):
                    continue
                tracker = value.strip()
                if not tracker or tracker in seen_trackers or len(tracker) > 2048:
                    continue
                valid, _reason = validate_tracker_url(tracker)
                if not valid:
                    continue
                seen_trackers.add(tracker)
                trackers.append(tracker)
                if len(trackers) >= 20:
                    break

        if version not in (1, 2):
            raise HelperError("TORRENT_INVALID", "The info hash version is not supported.")
        if version == 1 and not re.fullmatch(r"[0-9a-f]{40}", info_hash):
            raise HelperError("TORRENT_INVALID", "The v1 info hash is invalid.")
        if version == 2 and not re.fullmatch(r"[0-9a-f]{64}", info_hash):
            raise HelperError("TORRENT_INVALID", "The v2 info hash is invalid.")

        with self.lock:
            session = self.ensure_session({})
            if request_id in self.resolves:
                raise HelperError("INVALID_REQUEST", "A resolve request is already running.")
            params_obj = lt.add_torrent_params()
            if version == 1:
                params_obj.info_hashes = lt.info_hash_t(
                    lt.sha1_hash(bytes.fromhex(info_hash))
                )
            else:
                params_obj.info_hashes = lt.info_hash_t(
                    lt.sha256_hash(bytes.fromhex(info_hash))
                )
            params_obj.save_path = str(Path(metadata_path).parent)
            params_obj.name = "Resolving torrent"
            params_obj.flags &= ~lt.torrent_flags.paused
            # A metadata-only lookup must never allocate or download payload
            # files. libtorrent still fetches the torrent metadata in this mode.
            dont_download = getattr(lt.torrent_flags, "default_dont_download", None)
            if dont_download is not None:
                params_obj.flags |= dont_download
            try:
                handle = session.add_torrent(params_obj)
            except Exception as exc:
                sys.stderr.write(f"torrent resolve start failed: {exc}\n")
                raise HelperError("TORRENT_INVALID", "The info hash could not be added.")

            # Magnet trackers are user-supplied untrusted input. They were
            # already validated above (scheme + private/local host checks) and
            # are only used to bootstrap metadata discovery; the session IP
            # filter also blocks private address ranges at connect time.
            for tier, tracker in enumerate(trackers):
                try:
                    handle.add_tracker({"url": tracker, "tier": tier})
                except Exception:
                    pass
            if trackers:
                try:
                    handle.post_trackers()
                except Exception:
                    pass

            self.resolves[request_id] = {
                "handle": handle,
                "metadataPath": metadata_path,
                "startedAt": time.time(),
                "infoHash": info_hash,
                "version": version,
                "sourceKind": source_kind,
                "lastProgressAt": 0.0,
            }
            return {"started": True}

    def resolve_cancel(self, params: Dict[str, Any]) -> Dict[str, Any]:
        request_id = str(params.get("requestId", ""))
        with self.lock:
            entry = self.resolves.pop(request_id, None)
            if entry:
                self._remove_handle(entry["handle"])
                emit_event("resolve.cancelled", {"requestId": request_id})
            return {"cancelled": True}

    def add(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            session = self.ensure_session(params)
            metadata_path = validate_request_path(
                params.get("metadataPath"), "torrent metadata", ".torrent"
            )
            save_path = validate_request_path(params.get("savePath"), "save folder")
            original_ti = safe_torrent_info(metadata_path)
            info_hash, version = torrent_hash_info(original_ti)
            raw_priorities = params.get("filePriorities")
            priorities = (
                normalize_file_priorities(raw_priorities, original_ti.num_files())
                if isinstance(raw_priorities, list) and raw_priorities
                else priorities_from_indices(
                    params.get("fileIndices"), original_ti.num_files()
                )
            )
            if not any(priority > 0 for priority in priorities):
                raise HelperError(
                    "INVALID_REQUEST", "Select at least one file to download."
                )

            if info_hash in self.torrents:
                runtime = self.torrents[info_hash]
                self._apply_limits(runtime, params)
                runtime.seed_after_complete = as_bool(
                    params.get("seedAfterComplete"), runtime.seed_after_complete
                )
                # A resume/restart must honor priorities changed while paused.
                if priorities != runtime.priorities:
                    runtime.priorities = priorities
                    try:
                        runtime.handle.prioritize_files(priorities)
                    except Exception:
                        pass
                runtime.stopped = False
                runtime.completed_emitted = False
                if runtime.handle.is_paused():
                    runtime.handle.resume()
                return self.torrent_payload(runtime)

            handle = None
            temp_fd, temp_path = tempfile.mkstemp(
                prefix="nexfetch-sanitized-",
                suffix=".torrent",
                dir=os.path.dirname(metadata_path) or None,
            )
            os.close(temp_fd)
            try:
                ti = sanitize_torrent_file(metadata_path, temp_path)
                add_params = lt.add_torrent_params()
                add_params.ti = ti
                add_params.save_path = save_path
                add_params.flags &= ~lt.torrent_flags.paused
                max_connections_override = max(
                    0, min(1000, as_int(params.get("maxConnections"), 0) or 0)
                )
                add_params.max_connections = max_connections_override or int(
                    self.settings.get("perTorrentConnections", 100) or 100
                )
                download_limit = as_int(params.get("downloadLimitBytesPerSecond"), 0) or 0
                upload_limit = as_int(params.get("uploadLimitBytesPerSecond"), 0) or 0
                add_params.download_limit = download_limit
                add_params.upload_limit = upload_limit
                if bool(ti.priv()):
                    add_params.flags |= (
                        lt.torrent_flags.disable_dht
                        | lt.torrent_flags.disable_pex
                        | lt.torrent_flags.disable_lsd
                    )
                add_params.file_priorities = priorities
                try:
                    handle = session.add_torrent(add_params)
                except Exception as exc:
                    sys.stderr.write(f"torrent add failed: {exc}\n")
                    raise HelperError("TORRENT_INVALID", "The torrent could not be started.")
            finally:
                try:
                    os.remove(temp_path)
                except OSError:
                    pass

            runtime = TorrentRuntime(handle, metadata_path, ti.name() or "Torrent", params)
            runtime.priorities = priorities
            runtime.trackers = tracker_entries(ti)
            self.torrents[info_hash] = runtime
            return self.torrent_payload(runtime)

    def pause(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            runtime = self._get_runtime(params)
            runtime.handle.pause()
            return self.torrent_payload(runtime)

    def resume(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            runtime = self._get_runtime(params)
            runtime.handle.resume()
            runtime.stopped = False
            runtime.completed_emitted = False
            return self.torrent_payload(runtime)

    def stop_seeding(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            runtime = self._get_runtime(params)
            runtime.stopped = True
            runtime.seeding = False
            runtime.handle.pause()
            runtime.completed_at = runtime.completed_at or time.time()
            runtime.completed_emitted = True
            emit_event(
                "torrent.completed",
                {
                    "id": handle_hash_info(runtime.handle)[0],
                    "seeding": False,
                    "stopped": True,
                    "status": self.torrent_payload(runtime),
                },
            )
            return self.torrent_payload(runtime)

    def remove(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            runtime = self._get_runtime(params)
            delete_files = as_bool(params.get("deleteFiles"), False)
            handle = runtime.handle
            info_hash = handle_hash_info(handle)[0]
            try:
                self.session.remove_torrent(handle, lt.session.delete_files if delete_files else 0)
            except Exception:
                try:
                    self.session.remove_torrent(handle)
                except Exception:
                    pass
            self.torrents.pop(info_hash, None)
            return {"removed": True, "infoHash": info_hash}

    def set_limits(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            runtime = self._get_runtime(params)
            self._apply_limits(runtime, params)
            return self.torrent_payload(runtime)

    def set_seed_policy(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            runtime = self._get_runtime(params)
            runtime.seed_after_complete = as_bool(params.get("seedAfterComplete"), False)
            if runtime.seed_after_complete:
                runtime.stopped = False
                try:
                    runtime.handle.resume()
                except Exception:
                    pass
            else:
                runtime.stopped = True
                runtime.seeding = False
                try:
                    runtime.handle.pause()
                except Exception:
                    pass
            return self.torrent_payload(runtime)

    def set_file_priorities(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            runtime = self._get_runtime(params)
            ti = runtime.handle.get_torrent_info()
            priorities = normalize_file_priorities(
                params.get("filePriorities"), ti.num_files()
            )
            if not any(priority > 0 for priority in priorities):
                raise HelperError(
                    "INVALID_REQUEST", "Select at least one file to download."
                )
            runtime.priorities = priorities
            runtime.handle.prioritize_files(priorities)
            return self.torrent_payload(runtime)

    def find_more_peers(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            runtime = self._get_runtime(params)
            try:
                runtime.handle.force_reannounce(0)
            except Exception:
                pass
            try:
                runtime.handle.force_dht_announce()
            except Exception:
                pass
            try:
                runtime.handle.scrape_tracker()
            except Exception:
                pass
            return self.torrent_payload(runtime)

    def verify(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            runtime = self._get_runtime(params)
            runtime.handle.force_recheck()
            return self.torrent_payload(runtime)

    def status(self, params: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            runtime = self._get_runtime(params)
            return self.torrent_payload(runtime)

    def list(self) -> Dict[str, Any]:
        with self.lock:
            return {
                "torrents": [self.torrent_payload(runtime) for runtime in self.torrents.values()]
            }

    def shutdown(self) -> Dict[str, Any]:
        with self.lock:
            self.stopping = True
            for runtime in list(self.torrents.values()):
                try:
                    runtime.handle.pause()
                except Exception:
                    pass
            for entry in list(self.resolves.values()):
                self._remove_handle(entry["handle"])
            self.resolves.clear()
            if self.session is not None:
                try:
                    self.session.pause()
                except Exception:
                    pass
            return {"stopped": True}

    def poll(self) -> None:
        if self.session is None or self.stopping:
            return
        with self.lock:
            try:
                alerts = self.session.pop_alerts()
            except Exception:
                alerts = []
            for alert in alerts:
                name = type(alert).__name__
                if name == "portmap_alert":
                    self.nat_status = "mapped"
                elif name in {"portmap_error_alert", "listen_failed_alert"}:
                    self.nat_status = "unavailable"
                elif name == "torrent_error_alert":
                    try:
                        info_hash = handle_hash_info(alert.handle)[0]
                        runtime = self.torrents.get(info_hash)
                        if runtime:
                            emit_event(
                                "torrent.error",
                                {
                                    "id": info_hash,
                                    "message": str(alert.error),
                                },
                            )
                    except Exception:
                        pass

            now = time.time()
            for request_id, entry in list(self.resolves.items()):
                try:
                    st = entry["handle"].status()
                except Exception:
                    continue
                elapsed = now - entry["startedAt"]
                if st.has_metadata:
                    metadata_path = entry["metadataPath"]
                    try:
                        ti = entry["handle"].get_torrent_info()
                        sanitized_ti = write_sanitized_metadata(ti, metadata_path)
                        preview = preview_from_ti(
                            sanitized_ti, entry.get("sourceKind", "infohash")
                        )
                        self._remove_handle(entry["handle"])
                        self.resolves.pop(request_id, None)
                        emit_event(
                            "resolve.ready",
                            {
                                "requestId": request_id,
                                "preview": preview,
                                "metadataPath": metadata_path,
                            },
                        )
                    except Exception as exc:
                        try:
                            os.remove(metadata_path)
                        except OSError:
                            pass
                        self._remove_handle(entry["handle"])
                        self.resolves.pop(request_id, None)
                        if isinstance(exc, HelperError):
                            code, message = exc.code, exc.message
                        else:
                            code, message = (
                                "TORRENT_INVALID",
                                "The torrent metadata could not be saved.",
                            )
                            sys.stderr.write(f"torrent metadata resolution failed: {exc}\n")
                        emit_event(
                            "resolve.error",
                            {
                                "requestId": request_id,
                                "code": code,
                                "message": message,
                            },
                        )
                    continue
                if elapsed > RESOLVE_TIMEOUT_SECONDS:
                    self._remove_handle(entry["handle"])
                    self.resolves.pop(request_id, None)
                    emit_event(
                        "resolve.error",
                        {
                            "requestId": request_id,
                            "code": "TORRENT_NO_PEERS",
                            "message": (
                                "No peers shared metadata for this info hash. "
                                "Check the hash or open the .torrent file instead."
                            ),
                        },
                    )
                    continue
                if now - entry["lastProgressAt"] >= 1.0:
                    entry["lastProgressAt"] = now
                    try:
                        session_status = self.session.status()
                        dht_nodes = int(session_status.dht_nodes)
                    except Exception:
                        dht_nodes = None
                    peers = int(st.num_peers)
                    if elapsed > 15 and dht_nodes is not None and dht_nodes <= 0:
                        message = (
                            "No DHT nodes yet. Check your connection, "
                            "or open the .torrent file instead."
                        )
                    elif peers > 0:
                        message = "Peers found — requesting metadata…"
                    elif dht_nodes is not None and dht_nodes <= 0:
                        message = "Contacting the DHT…"
                    else:
                        message = "Searching the DHT for peers…"
                    emit_event(
                        "resolve.progress",
                        {
                            "requestId": request_id,
                            "dhtNodes": dht_nodes,
                            "peers": peers,
                            "elapsedMs": int(elapsed * 1000),
                            "message": message,
                        },
                    )

            for info_hash, runtime in list(self.torrents.items()):
                try:
                    payload = self.torrent_payload(runtime, include_peers=True)
                    emit_event("torrent.update", payload)
                    if payload["state"] == "completed" and not runtime.completed_emitted:
                        runtime.completed_emitted = True
                        emit_event(
                            "torrent.completed",
                            {
                                "id": info_hash,
                                "seeding": False,
                                "stopped": runtime.stopped,
                                "status": self.torrent_payload(runtime),
                            },
                        )
                    elif payload["state"] == "seeding" and not runtime.completed_emitted:
                        runtime.completed_emitted = True
                        emit_event(
                            "torrent.completed",
                            {
                                "id": info_hash,
                                "seeding": True,
                                "stopped": False,
                                "status": self.torrent_payload(runtime),
                            },
                        )
                except Exception:
                    continue

    def torrent_payload(self, runtime: TorrentRuntime, include_peers: bool = True) -> Dict[str, Any]:
        handle = runtime.handle
        st = handle.status()
        ti = None
        try:
            ti = handle.get_torrent_info()
        except Exception:
            pass
        info_hash, hash_version = handle_hash_info(handle)
        state = state_name(st.state)
        if bool(getattr(st, "paused", False)) and state not in {"completed", "seeding"}:
            state = "paused"
        if runtime.stopped and state in {"finished", "seeding"}:
            state = "completed"
        if (st.is_finished or st.is_seeding) and runtime.seed_after_complete and not runtime.stopped:
            state = "seeding"
        if st.is_finished and not runtime.completed_at:
            runtime.completed_at = time.time()
            if not runtime.seed_after_complete:
                runtime.stopped = True
                try:
                    handle.pause()
                except Exception:
                    pass
                state = "completed"
        if runtime.stopped and not st.is_finished:
            state = "paused"

        total_done = int(getattr(st, "total_done", 0) or 0)
        total_wanted = int(getattr(st, "total_wanted", 0) or 0)
        download_rate = int(getattr(st, "download_rate", 0) or 0)
        upload_rate = int(getattr(st, "upload_rate", 0) or 0)
        remaining = max(0, total_wanted - total_done)
        eta = int(remaining / download_rate) if download_rate > 0 and remaining > 0 else None
        uploaded = int(getattr(st, "total_upload", 0) or 0)
        ratio = (uploaded / total_done) if total_done > 0 else None
        progress = float(getattr(st, "progress", 0.0) or 0.0)
        seeds_connected = int(getattr(st, "num_seeds", 0) or 0)
        peers_connected = int(getattr(st, "num_peers", 0) or 0)
        seeds_available = int(getattr(st, "num_complete", -1) or -1)
        peers_available = int(getattr(st, "num_incomplete", -1) or -1)
        error_message = None
        try:
            errc = getattr(st, "errc", None)
            if errc is not None and getattr(errc, "value", lambda: 0)() != 0:
                error_message = str(errc.message())
        except Exception:
            pass

        files: List[Dict[str, Any]] = []
        if ti is not None:
            try:
                progress_values = handle.file_progress()
            except Exception:
                progress_values = []
            for index, entry in enumerate(ti.files()):
                normalized = entry.path.replace("\\", "/")
                name = normalized.rsplit("/", 1)[-1]
                priority = (
                    runtime.priorities[index]
                    if index < len(runtime.priorities)
                    else DEFAULT_FILE_PRIORITY
                )
                files.append(
                    {
                        "index": index,
                        "path": normalized,
                        "name": name,
                        "sizeBytes": int(entry.size),
                        "selected": priority > 0,
                        "priority": priority,
                        "executable": os.path.splitext(name)[1].lower()
                        in EXECUTABLE_EXTENSIONS,
                        "downloadedBytes": (
                            int(progress_values[index]) if index < len(progress_values) else None
                        ),
                    }
                )

        session_status = None
        try:
            session_status = self.session.status() if self.session is not None else None
        except Exception:
            pass
        dht_nodes = (
            int(session_status.dht_nodes)
            if session_status is not None and hasattr(session_status, "dht_nodes")
            else None
        )
        listen_port = self.session.listen_port() if self.session is not None else None
        incoming = bool(
            session_status.has_incoming_connections
            if session_status is not None and hasattr(session_status, "has_incoming_connections")
            else False
        )

        return {
            "id": info_hash,
            "title": clean_text(st.name, 300) or runtime.title,
            "state": state,
            "progress": progress,
            "downloadedBytes": total_done,
            "totalBytes": total_wanted or int(getattr(st, "total", 0) or 0),
            "downloadRateBytesPerSecond": download_rate,
            "uploadRateBytesPerSecond": upload_rate,
            "etaSeconds": eta,
            "uploadedBytes": uploaded,
            "ratio": ratio,
            "seedsConnected": seeds_connected,
            "seedsAvailable": seeds_available if seeds_available >= 0 else None,
            "peersConnected": peers_connected,
            "peersAvailable": peers_available if peers_available >= 0 else None,
            "isPrivate": bool(ti.priv()) if ti is not None else bool(runtime.options.get("isPrivate")),
            "infoHash": info_hash,
            "hashVersion": hash_version,
            "files": files,
            "trackers": tracker_status(handle) or runtime.trackers,
            "peers": peer_entries(handle) if include_peers else [],
            "downloadLimitBytesPerSecond": runtime.download_limit or None,
            "uploadLimitBytesPerSecond": runtime.upload_limit or None,
            "maxConnections": runtime.max_connections_override or None,
            "seedAfterComplete": runtime.seed_after_complete,
            "discovery": {
                "dht": not bool(ti.priv()) if ti is not None else True,
                "pex": not bool(ti.priv()) if ti is not None else True,
                "lsd": not bool(ti.priv()) if ti is not None else True,
                "natMapping": bool(self.settings.get("natMapping", True)),
                "natStatus": (
                    self.nat_status
                    if self.settings.get("natMapping", True)
                    else "disabled"
                ),
                "listenPort": listen_port,
                "incomingConnections": incoming,
                "dhtNodes": dht_nodes,
                "webSeeds": "disabled",
            },
            "error": error_message,
        }

    def _get_runtime(self, params: Dict[str, Any]) -> TorrentRuntime:
        info_hash = str(params.get("infoHash", "")).strip().lower()
        runtime = self.torrents.get(info_hash)
        if runtime is None:
            raise HelperError("TORRENT_NOT_FOUND", "The torrent is no longer active.")
        return runtime

    def _apply_limits(self, runtime: TorrentRuntime, params: Dict[str, Any]) -> None:
        download_limit = as_int(params.get("downloadLimitBytesPerSecond"), 0) or 0
        upload_limit = as_int(params.get("uploadLimitBytesPerSecond"), 0) or 0
        max_connections_override = max(
            0, min(1000, as_int(params.get("maxConnections"), 0) or 0)
        )
        effective_max_connections = max_connections_override or int(
            self.settings.get("perTorrentConnections", 100) or 100
        )
        runtime.download_limit = download_limit
        runtime.upload_limit = upload_limit
        runtime.max_connections_override = max_connections_override
        try:
            runtime.handle.set_download_limit(download_limit)
            runtime.handle.set_upload_limit(upload_limit)
            runtime.handle.set_max_connections(effective_max_connections)
        except Exception:
            pass

    def _remove_handle(self, handle: Any) -> None:
        if self.session is None:
            return
        try:
            self.session.remove_torrent(handle)
        except Exception:
            pass

    @staticmethod
    def _safe_rmtree(path: Path) -> None:
        # Only remove a directory that looks like a torrent payload; never a drive root.
        try:
            resolved = path.resolve()
            if resolved.parent == resolved:
                return
            if len(resolved.parts) < 3:
                return
            shutil.rmtree(resolved, ignore_errors=True)
        except Exception:
            pass


def handle_request(session: Session, request: Dict[str, Any]) -> None:
    request_id = request.get("id")
    method = request.get("method")
    params = request.get("params") if isinstance(request.get("params"), dict) else {}
    try:
        if method == "ping":
            result = {"pong": True}
        elif method == "session.configure":
            result = session.configure(params)
        elif method == "session.status":
            status = session.session.status() if session.session is not None else None
            result = {
                "dhtNodes": int(status.dht_nodes) if status is not None else 0,
                "listenPort": session.session.listen_port() if session.session is not None else None,
                "profile": session.settings.get("profile"),
                "natMapping": session.settings.get("natMapping"),
                "natStatus": session.nat_status,
            }
        elif method == "torrent.inspect":
            output_path = params.get("outputPath")
            result = session.inspect(
                params.get("path"),
                output_path if isinstance(output_path, str) and output_path else None,
            )
        elif method == "torrent.resolve_start":
            result = session.resolve_start(params)
        elif method == "torrent.resolve_cancel":
            result = session.resolve_cancel(params)
        elif method == "torrent.add":
            result = session.add(params)
        elif method == "torrent.pause":
            result = session.pause(params)
        elif method == "torrent.resume":
            result = session.resume(params)
        elif method == "torrent.stop_seeding":
            result = session.stop_seeding(params)
        elif method == "torrent.remove":
            result = session.remove(params)
        elif method == "torrent.set_limits":
            result = session.set_limits(params)
        elif method == "torrent.set_seed_policy":
            result = session.set_seed_policy(params)
        elif method == "torrent.set_file_priorities":
            result = session.set_file_priorities(params)
        elif method == "torrent.find_more_peers":
            result = session.find_more_peers(params)
        elif method == "torrent.verify":
            result = session.verify(params)
        elif method == "torrent.status":
            result = session.status(params)
        elif method == "torrent.list":
            result = session.list()
        elif method == "session.shutdown":
            result = session.shutdown()
            ok_response(request_id, result)
            return
        else:
            raise HelperError("INVALID_REQUEST", f"Unknown method: {method}")
        ok_response(request_id, result)
    except HelperError as exc:
        error_response(request_id, exc.code, exc.message)
    except Exception as exc:
        sys.stderr.write(f"unhandled helper error: {exc}\n")
        error_response(
            request_id, "TORRENT_HELPER_ERROR", "The torrent engine reported an internal error."
        )


def poller_loop(session: Session) -> None:
    while not session.stopping:
        try:
            session.poll()
        except Exception:
            pass
        time.sleep(UPDATE_INTERVAL_SECONDS)


def main() -> None:
    session = Session()
    poller = threading.Thread(target=poller_loop, args=(session,), daemon=True)
    poller.start()
    emit_event("helper.ready", {"version": lt.__version__})
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except json.JSONDecodeError:
            error_response(None, "INVALID_REQUEST", "Malformed JSON request.")
            continue
        if not isinstance(request, dict):
            error_response(None, "INVALID_REQUEST", "Request must be an object.")
            continue
        handle_request(session, request)


if __name__ == "__main__":
    main()
