"""Offline checks for independent receipt caches and minute publication timing."""
import fcntl
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from node_preview import aster_market_relay as relay
from node_preview.publisher import _next_minute_delay


class RelayTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.private = self.root / "state" / "aster-market-relay"
        self.private.mkdir(parents=True)
        self.saved = self.root / "state" / relay.ASTER_GITHUB_FILE
        self.saved.write_bytes(b"previous")
        self.request = relay.Config(relay.REPOSITORY, branch=relay.REQUEST_BRANCH, prefix="request")
        self.receipt = relay.Config(relay.REPOSITORY, branch=relay.DATA_BRANCH, prefix="receipt")
        self.commit = "a" * 40
        self.data = {"quote": {"source_at": "quote", "depth_source_at": "depth"}, "checked_at": "time"}
        for p in [patch.object(relay.Config, "environment", return_value=self.request),
                  patch.dict(os.environ, RUNTIME_DIRECTORY=str(self.root))]:
            p.start()
            self.addCleanup(p.stop)

    def test_locked_request_never_touched_even_when_reserve_is_locked(self):
        with patch.object(relay, "GitTransport", side_effect=lambda config, base: base):
            reserve = self.private / "reserve"
            self.assertEqual(relay._request_transport(self.private, self.root), self.private)
            for base, lock, expected in [(self.private, "shallow.lock", reserve),
                                         (reserve, "config.lock", self.root)]:
                repo = base / f"{self.request.identity()}.git"
                repo.mkdir()
                marker = repo / lock
                marker.write_bytes(b"do not remove")
                self.assertEqual(relay._request_transport(self.private, self.root), expected)
                self.assertEqual(marker.read_bytes(), b"do not remove")

    def test_reader_is_per_slot_not_per_poll(self):
        old = self.private / f"{self.receipt.identity()}.git"
        old.mkdir()
        lock = old / "shallow.lock"
        lock.touch()
        with patch.object(relay, "GitTransport", side_effect=lambda config, base: base), \
                patch.object(relay, "request_market", return_value=self.commit) as request, \
                patch.object(relay, "read_receipt", side_effect=[None, self.data, self.data]) as read, \
                patch.object(relay.time, "sleep"), patch.object(relay.time, "time", return_value=1200) as clock:
            for slot in (1200, 1320):
                clock.return_value = slot
                self.assertEqual(relay.collect(self.root)["slot"], slot)
        self.assertEqual(request.call_count, 2)
        a, b, c = [call.args[0] for call in read.call_args_list]
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)
        self.assertFalse(a.exists() or c.exists())
        self.assertTrue(lock.exists())
        self.assertEqual(json.loads(self.saved.read_bytes()), self.data)

    def test_duplicate_runner_cannot_request(self):
        with (self.private / "relay.flock").open("a") as lock, patch.object(relay, "request_market") as request:
            fcntl.flock(lock, fcntl.LOCK_EX)
            with self.assertRaises(BlockingIOError):
                relay.collect(self.root)
            request.assert_not_called()
        self.assertEqual(self.saved.read_bytes(), b"previous")

    def test_late_fetch_cannot_replace_last_receipt(self):
        with patch.object(relay, "GitTransport"), patch.object(relay, "request_market", return_value=self.commit), \
                patch.object(relay.time, "time", return_value=1200) as clock:
            def late(*args):
                clock.return_value = 1315
                return self.data
            with patch.object(relay, "read_receipt", side_effect=late), self.assertRaises(relay.BackupError):
                relay.collect(self.root)
        self.assertEqual(self.saved.read_bytes(), b"previous")

    def test_wrong_request_never_accepted(self):
        reader = Mock()
        reader._head.return_value = "f" * 40
        reader._git.return_value = json.dumps({"slot": 1200, "request_commit": self.commit}).encode()
        self.assertIsNone(relay.read_receipt(reader, 1320, self.commit))
        self.assertIsNone(relay.read_receipt(reader, 1200, "b" * 40))

    def test_same_slot_does_not_push_again(self):
        request = Mock()
        request._head.return_value = self.commit
        request._git.return_value = b"Aster market slot 1200\n"
        self.assertEqual(relay.request_market(request, 1200), self.commit)
        request._git.assert_called_once_with(["show", "-s", "--format=%B", self.commit])

    def test_minute_schedule_survives_restart_and_drift(self):
        for second in (0, 9.25, 21, 49, 53.9, 54, 55, 59.99):
            delay = _next_minute_delay(1200 + second)
            self.assertTrue(5 <= delay < 65)
            self.assertAlmostEqual((1200 + second + delay) % 60, 54)
        self.assertEqual(_next_minute_delay(1256), 58)
