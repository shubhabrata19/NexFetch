"""Unit tests for the pure helper routines that enforce safety boundaries.

Run with the project's torrent-helper virtual environment:

    .venv-torrent-helper/Scripts/python.exe -m unittest discover -s tools/torrent-helper/tests
"""

from __future__ import annotations

import os
import pathlib
import sys
import tempfile
import unittest
from typing import Any
from unittest import mock

import libtorrent as lt

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import nexfetch_torrent_helper as helper  # noqa: E402


class NetworkClassificationTests(unittest.TestCase):
    def test_private_and_transition_addresses_are_blocked(self) -> None:
        blocked = [
            "127.0.0.1",
            "10.0.0.5",
            "172.16.5.4",
            "192.168.1.10",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "224.0.0.1",
            "::",
            "::1",
            "fd00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
            "::ffff:10.0.0.1",
            "::ffff:192.168.0.5",
            "64:ff9b::7f00:1",
            "64:ff9b::a00:1",
            "2002:7f00:1::1",
            "2002:a00:1::1",
        ]
        for address in blocked:
            with self.subTest(address=address):
                self.assertTrue(helper.is_private_address(address))

    def test_public_addresses_are_allowed(self) -> None:
        allowed = [
            "8.8.8.8",
            "1.1.1.1",
            "93.184.216.34",
            "2606:4700:4700::1111",
            "::ffff:8.8.8.8",
        ]
        for address in allowed:
            with self.subTest(address=address):
                self.assertFalse(helper.is_private_address(address))

    def test_unparseable_addresses_fail_closed(self) -> None:
        for value in ["", "not-an-address", "example.com", "127.0.0.1:8080"]:
            with self.subTest(value=value):
                self.assertTrue(helper.is_private_address(value))

    def test_ip_filter_blocks_mapped_and_transition_addresses(self) -> None:
        ip_filter = helper.build_ip_filter()
        for address in [
            "127.0.0.1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.5",
            "::ffff:169.254.169.254",
            "64:ff9b::7f00:1",
            "2002:7f00:1::1",
            "::1",
            "fd00::1",
            "fe80::1",
        ]:
            with self.subTest(address=address):
                self.assertEqual(ip_filter.access(address), 1)
        for address in ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]:
            with self.subTest(address=address):
                self.assertEqual(ip_filter.access(address), 0)


class TrackerValidationTests(unittest.TestCase):
    def test_rejects_mapped_ipv6_and_private_trackers(self) -> None:
        for url in [
            "http://[::ffff:127.0.0.1]:8080/announce",
            "http://[::ffff:169.254.169.254]/announce",
            "http://[::ffff:10.0.0.1]:9000/announce",
            "http://127.0.0.1:8080/announce",
            "http://[::1]:8080/announce",
            "http://localhost/announce",
            "http://printer.local/announce",
            "http://169.254.169.254/latest/meta-data/",
            "http://[64:ff9b::7f00:1]/announce",
            "http://[2002:7f00:1::1]/announce",
            "http://user:password@8.8.8.8/announce",
            "http://user@8.8.8.8/announce",
            "file:///etc/passwd",
            "wss://8.8.8.8/announce",
        ]:
            with self.subTest(url=url):
                valid, _reason = helper.validate_tracker_url(url)
                self.assertFalse(valid)

    def test_accepts_public_tracker_literals(self) -> None:
        for url in [
            "http://8.8.8.8:6969/announce",
            "https://1.1.1.1/announce",
            "udp://8.8.8.8:1337/announce",
        ]:
            with self.subTest(url=url):
                valid, reason = helper.validate_tracker_url(url)
                self.assertTrue(valid, reason)

    def test_hostname_resolution_fails_closed(self) -> None:
        with mock.patch.object(helper.socket, "getaddrinfo", side_effect=OSError("dns failure")):
            valid, _reason = helper.validate_tracker_url("http://tracker.example.com/announce")
            self.assertFalse(valid)

    def test_hostname_with_any_private_resolution_is_rejected(self) -> None:
        def fake_getaddrinfo(*_args, **_kwargs):
            return [
                (helper.socket.AF_INET6, 0, 6, "", ("2606:4700:4700::1111", 0, 0, 0)),
                (helper.socket.AF_INET6, 0, 6, "", ("::ffff:127.0.0.1", 0, 0, 0)),
            ]

        with mock.patch.object(helper.socket, "getaddrinfo", side_effect=fake_getaddrinfo):
            valid, _reason = helper.validate_tracker_url("http://tracker.example.com/announce")
            self.assertFalse(valid)

    def test_hostname_resolving_to_public_addresses_is_allowed(self) -> None:
        def fake_getaddrinfo(*_args, **_kwargs):
            return [(helper.socket.AF_INET, 0, 6, "", ("93.184.216.34", 0))]

        with mock.patch.object(helper.socket, "getaddrinfo", side_effect=fake_getaddrinfo):
            valid, reason = helper.validate_tracker_url("http://tracker.example.com/announce")
            self.assertTrue(valid, reason)


class PathAndTextSafetyTests(unittest.TestCase):
    def test_safe_path_rejects_controls_bidi_and_traversal(self) -> None:
        for path in [
            "../evil.txt",
            "Sintel/../../evil.txt",
            "/absolute/path",
            "C:/windows/system32",
            "folder/bad\x7fname.txt",
            "folder/invoice\u202egnp.exe",
            "folder/zero\u200bwidth.txt",
            "folder/left\u2066right.txt",
            "folder/CON.txt",
            "folder/trailing.",
            "folder/trailing ",
            "folder/colon:stream",
        ]:
            with self.subTest(path=path):
                self.assertFalse(helper.safe_path(path))

    def test_safe_path_accepts_normal_relative_paths(self) -> None:
        for path in ["Sintel/a.mkv", "Sintel/sub/b.srt", "日本語/café.txt"]:
            with self.subTest(path=path):
                self.assertTrue(helper.safe_path(path))

    def test_torrent_entries_reject_mixed_roots_and_symlinks(self) -> None:
        from types import SimpleNamespace

        with self.assertRaises(helper.HelperError) as mixed:
            helper.validate_torrent_entries(
                [
                    SimpleNamespace(path="Sintel/a.mkv", symlink_attribute=False),
                    SimpleNamespace(path="Other/evil.exe", symlink_attribute=False),
                ]
            )
        self.assertEqual(mixed.exception.code, "TORRENT_UNSAFE")

        with self.assertRaises(helper.HelperError) as symlink:
            helper.validate_torrent_entries(
                [SimpleNamespace(path="Sintel/link", symlink_attribute=True)]
            )
        self.assertEqual(symlink.exception.code, "TORRENT_UNSAFE")

        helper.validate_torrent_entries(
            [
                SimpleNamespace(path="Sintel/a.mkv", symlink_attribute=False),
                SimpleNamespace(path="Sintel/sub/b.srt", symlink_attribute=False),
            ]
        )

    def test_risky_extensions_cover_scripts_macros_and_images(self) -> None:
        for extension in [
            ".hta",
            ".wsf",
            ".wsh",
            ".msc",
            ".lnk",
            ".url",
            ".reg",
            ".dll",
            ".docm",
            ".xlsm",
            ".pptm",
            ".iso",
        ]:
            self.assertIn(extension, helper.EXECUTABLE_EXTENSIONS)
        self.assertNotIn(".mkv", helper.EXECUTABLE_EXTENSIONS)

    def test_clean_text_strips_controls_and_bidi_overrides(self) -> None:
        self.assertEqual(helper.clean_text("  hello\x00\x7f\u202eworld  "), "helloworld")
        self.assertEqual(helper.clean_text("\u2066spoof\u2069"), "spoof")
        self.assertIsNone(helper.clean_text("\u202e"))


class RequestPathValidationTests(unittest.TestCase):
    def test_rejects_missing_relative_device_and_wrong_suffix_paths(self) -> None:
        for value in [None, "", "   ", "relative/file.torrent", "C:\\file.txt", "\\\\?\\C:\\x.torrent", "bad\x00name.torrent"]:
            with self.subTest(value=value):
                with self.assertRaises(helper.HelperError):
                    helper.validate_request_path(value, "file", ".torrent")

    def test_accepts_absolute_matching_path(self) -> None:
        path = os.path.abspath(os.path.join("tmp", "metadata.torrent"))
        self.assertEqual(helper.validate_request_path(path, "file", ".torrent"), path)
        self.assertTrue(
            helper.validate_request_path(os.path.abspath("folder"), "save").endswith("folder")
        )

    def test_safe_metadata_path_creates_parent_for_valid_path(self) -> None:
        directory = tempfile.mkdtemp(prefix="nexfetch-helper-path-")
        self.addCleanup(lambda: __import__("shutil").rmtree(directory, ignore_errors=True))
        target = os.path.join(directory, "nested", "metadata.torrent")
        resolved = helper.safe_metadata_path(target)
        self.assertEqual(resolved, str(pathlib.Path(target).resolve()))
        self.assertTrue(os.path.isdir(os.path.dirname(target)))


class MetadataSanitizationTests(unittest.TestCase):
    def _make_torrent_info(self) -> tuple[Any, bytes]:
        directory = tempfile.mkdtemp(prefix="nexfetch-helper-test-")
        self.addCleanup(lambda: __import__("shutil").rmtree(directory, ignore_errors=True))
        payload = os.path.join(directory, "payload.bin")
        with open(payload, "wb") as handle:
            handle.write(b"nexfetch test payload" * 500)
        storage = lt.file_storage()
        lt.add_files(storage, payload)
        creator = lt.create_torrent(storage)
        lt.set_piece_hashes(creator, directory)
        generated = creator.generate()
        return lt.torrent_info(generated), lt.bencode(generated)

    def test_sanitize_bytes_strips_web_seeds_nodes_and_unsafe_trackers(self) -> None:
        ti, raw = self._make_torrent_info()
        original_hash = helper.torrent_hash_info(ti)
        decoded = helper.bdecode(raw)
        decoded[b"url-list"] = [b"http://127.0.0.1/seed"]
        decoded[b"httpseeds"] = [b"http://169.254.169.254/seed"]
        decoded[b"nodes"] = [[b"127.0.0.1", 6881]]
        decoded[b"announce"] = b"http://[::ffff:127.0.0.1]:8080/announce"
        decoded[b"announce-list"] = [
            [b"http://[::ffff:127.0.0.1]:8080/announce", b"udp://8.8.8.8:1337/announce"]
        ]

        sanitized = helper.bdecode(helper.sanitize_torrent_bytes(helper.bencode(decoded)))

        self.assertNotIn(b"url-list", sanitized)
        self.assertNotIn(b"httpseeds", sanitized)
        self.assertNotIn(b"nodes", sanitized)
        self.assertNotIn(b"announce", sanitized)
        self.assertEqual(sanitized[b"announce-list"], [[b"udp://8.8.8.8:1337/announce"]])
        sanitized_ti = lt.torrent_info(sanitized)
        self.assertEqual(helper.torrent_hash_info(sanitized_ti), original_hash)

    def test_safe_torrent_info_rejects_symlink_entries(self) -> None:
        directory = tempfile.mkdtemp(prefix="nexfetch-helper-symlink-")
        self.addCleanup(lambda: __import__("shutil").rmtree(directory, ignore_errors=True))
        info = {
            b"name": b"Sintel",
            b"piece length": 16384,
            b"pieces": b"0" * 20,
            b"files": [
                {
                    b"length": 0,
                    b"path": [b"link"],
                    b"attr": b"l",
                    b"symlink path": [b"target.txt"],
                },
                {b"length": 100, b"path": [b"a.txt"]},
            ],
        }
        torrent_path = os.path.join(directory, "symlink.torrent")
        with open(torrent_path, "wb") as handle:
            handle.write(helper.bencode({b"info": info}))

        with self.assertRaises(helper.HelperError) as raised:
            helper.safe_torrent_info(torrent_path)
        self.assertEqual(raised.exception.code, "TORRENT_UNSAFE")

    def test_write_sanitized_metadata_validates_and_atomically_replaces(self) -> None:
        ti, _raw = self._make_torrent_info()
        original_hash = helper.torrent_hash_info(ti)
        directory = tempfile.mkdtemp(prefix="nexfetch-helper-meta-")
        self.addCleanup(lambda: __import__("shutil").rmtree(directory, ignore_errors=True))
        output = os.path.join(directory, "metadata.torrent")

        sanitized_ti = helper.write_sanitized_metadata(ti, output)

        self.assertTrue(os.path.isfile(output))
        self.assertEqual(helper.torrent_hash_info(sanitized_ti), original_hash)
        self.assertFalse(os.path.exists(f"{output}.{os.getpid()}.tmp"))
        with open(output, "rb") as handle:
            decoded = helper.bdecode(handle.read())
        self.assertNotIn(b"nodes", decoded)


if __name__ == "__main__":
    unittest.main()
