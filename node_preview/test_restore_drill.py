"""Restore a real freeze format with synthetic inputs and an in-memory Git remote."""
from __future__ import annotations

import fcntl
import gzip
import json
import socket
import sqlite3
import subprocess
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from node_preview import daily_metrics as dm, restore_drill
from node_preview.bootstrap import atomic_json
from node_preview.chain import ZERO
from node_preview.freeze import DAY, archive_name, freeze, sha256
from node_preview.github_backup import Config, Snapshot, _blob_sha, read_snapshot
from node_preview.test_collector import FakeRPC, account, user
from node_preview.test_freeze import FakeMetrics

TARGET = 20_000 * DAY
DAY_NAME = archive_name(TARGET)
HEAD = "a" * 40
PRIVATE_ADDRESS = account(333)


class RestoreDrillTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.state = self.root / "state"
        self.state.mkdir()
        self.status = self.state / "restore-drill-status.json"
        self.config = Config("offline/test")
        self.receipts = self.state / "github-backup" / self.config.identity()
        self.main_receipt = self.receipts / f"{DAY_NAME}.json"
        self.remote = {}
        self.mock(Config, "environment", return_value=self.config)
        self.transport = self.mock(restore_drill, "GitTransport")
        self.client = self.transport.return_value
        self.client._head.return_value = HEAD
        self.client._git.side_effect = self.read_git
        for obj, name in ((socket, "create_connection"), (subprocess, "run")):
            blocked = self.mock(obj, name, side_effect=AssertionError("Offline test"))
            self.addCleanup(blocked.assert_not_called)
        self.addCleanup(self.client.publish.assert_not_called)

        # Exercise zero power, ties at high precision and the private tail beyond rank 100.
        rpc = FakeRPC()
        for height, block in rpc.all_blocks.items():
            block["timestamp"] = hex(TARGET + (height - 10) * 3)
        rpc.data = {account(i): user(account(i), 10**24 + i // 2, PRIVATE_ADDRESS)
                    for i in range(104)}
        rpc.data[ZERO] = user(ZERO)
        with closing(sqlite3.connect(self.state / "preview.sqlite3")) as db, db:
            db.execute("CREATE TABLE addresses(address TEXT PRIMARY KEY)")
            db.executemany("INSERT INTO addresses VALUES(?)", [(a,) for a in rpc.data])
        with patch("time.time", return_value=TARGET + 120):
            freeze(self.root, at=TARGET, workers=1, rpc_client=rpc, metric_store=FakeMetrics())
        self.archive = self.root / "archives" / DAY_NAME
        self.power = self.archive / "power.jsonl.gz"
        self.base = read_snapshot(self.archive)
        self.store(self.base, self.main_receipt)
        atomic_json(self.state / "daily-metrics/start.json", {"started_at": TARGET})
        self.proof(dm.ADDRESS, dict(source=dm.EXPLORER_API + "/stats", exact_cutoff=False,
                                   total_wallets=888, received_at=TARGET + 2, offset_seconds=2))
        self.proof(dm.HOLDERS, dict(block_number=self.base.source_block, block_hash=self.base.source_hash,
                                   block_timestamp=TARGET - 3, collected_at=TARGET + 20, row_count=100,
                                   scope="indexed_non_system_addresses", excluded_systems=True,
                                   indexed_count=105, top100_total_wei="200", share_denominator_wei="400",
                                   top100_share_percent="50.00000000"))

    def mock(self, obj, name, **kwargs):
        p = patch.object(obj, name, **kwargs)
        self.addCleanup(p.stop)
        return p.start()

    def store(self, snapshot, receipt):
        self.remote.update(self.config.paths(snapshot))
        atomic_json(receipt, dict(inventory=snapshot.inventory(), verified=True, commit="b" * 40,
                                 verified_head=HEAD, repository=self.config.repository,
                                 branch=self.config.branch, private_exports_uploaded=False,
                                 uploaded_at=TARGET + 200, last_verified_at=TARGET + 200))

    def proof(self, name, fields):
        data = {"schema": 1, "target_timestamp": TARGET, **fields}
        raw = (json.dumps(data, separators=(",", ":")) + "\n").encode()
        self.store(Snapshot(DAY_NAME, TARGET, self.base.source_block, self.base.source_hash,
                            {name: raw}), self.receipts / f"{DAY_NAME}.{name}")

    def read_git(self, args):
        if args[0] == "ls-tree":
            self.assertIn(HEAD, args)
            requested = args[args.index("--") + 1:]
            return b"".join(f"100644 blob {_blob_sha(raw)} {len(raw)}\t{path}\0".encode()
                            for path, raw in self.remote.items() if path in requested)
        self.assertEqual(args[:2], ["cat-file", "blob"])
        return next(raw for raw in self.remote.values() if _blob_sha(raw) == args[2])

    def inputs(self):
        return {p: p.read_bytes() for p in self.root.rglob("*") if p.is_file()
                and p not in {self.status, self.state / "restore-drill.lock"}}

    def check(self, expected="error", now=TARGET + dm.GRACE):
        before = self.inputs()
        report = restore_drill.run(self.root, now=now)
        self.assertEqual(report["state"], expected, report)
        self.assertEqual(self.inputs(), before)
        self.assertFalse((self.root / "site").exists())
        for call in self.transport.call_args_list:
            self.assertFalse(call.args[1].exists(), "Temporary restore staging directory left behind")
        if expected != "busy":
            saved = self.status.read_bytes()
            self.assertEqual(json.loads(saved)["state"], expected)
            for secret in (PRIVATE_ADDRESS, account(0), "TEST_SECRET"):
                self.assertNotIn(secret, saved.decode())
                self.assertNotIn(secret, json.dumps(report))
        return report

    def test_recover_from_remote_without_local_public_files_or_live_database(self):
        for name in self.base.files:
            (self.archive / name).unlink()
        (self.state / "preview.sqlite3").unlink()
        report = self.check("complete")
        self.assertEqual(report["target_timestamp"], TARGET)
        self.assertEqual(report["archive"], DAY_NAME)
        self.assertEqual(report["known_count"], 105)
        self.assertEqual(report["positive_power_count"], 104)
        self.assertEqual(report["discovered_total_power"], str(104 * 10**24 + 2652))
        self.assertEqual(report["public_rows"], 100)
        self.assertEqual(report["proofs"], 2)
        fetched = {c.args[0][-1] for c in self.client._git.call_args_list if c.args[0][0] == "cat-file"}
        self.assertEqual(fetched, {_blob_sha(raw) for raw in self.remote.values()})
        self.assertNotIn("power.jsonl.gz", str(self.client.mock_calls))

    def test_only_latest_due_day_and_no_fallback_to_yesterday(self):
        self.check("complete", TARGET + DAY + dm.GRACE - 1)
        self.check("error", TARGET + DAY + dm.GRACE)

    def test_missing_remote_proof_with_and_without_local_receipt(self):
        del self.remote[f"snapshots/{DAY_NAME}/{dm.HOLDERS}"]
        self.check()
        (self.receipts / f"{DAY_NAME}.{dm.HOLDERS}").unlink()
        self.check()

    def test_genuine_late_first_capture_needs_only_address_proof(self):
        atomic_json(self.state / "daily-metrics/start.json",
                    {"started_at": TARGET + dm.CAPTURE_WINDOW})
        del self.remote[f"snapshots/{DAY_NAME}/{dm.HOLDERS}"]
        (self.receipts / f"{DAY_NAME}.{dm.HOLDERS}").unlink()
        self.assertEqual(self.check("complete")["proofs"], 1)

    def test_remote_manifest_tampering_rejected_despite_intact_local_copy(self):
        self.remote[f"snapshots/{DAY_NAME}/manifest.json"] += b" "
        self.check()

    def test_missing_or_revoked_receipt(self):
        receipt = json.loads(self.main_receipt.read_bytes())
        atomic_json(self.main_receipt, {**receipt, "verified": False})
        self.check()
        self.main_receipt.unlink()
        self.check()

    def test_invalid_proof_even_with_matching_receipt(self):
        name = dm.HOLDERS
        data = json.loads(self.remote[f"snapshots/{DAY_NAME}/{name}"])
        data["block_hash"] = "0x" + "f" * 64
        self.proof(name, data)
        self.check()

    def test_missing_truncated_or_symlinked_private_file(self):
        original = self.power.read_bytes()
        self.power.write_bytes(original[:-1] + bytes([original[-1] ^ 1]))
        self.check()
        self.power.write_bytes(original[:-10])
        self.check()
        self.power.unlink()
        self.check()
        other = self.root / "other.gz"
        other.write_bytes(original)
        self.power.symlink_to(other)
        self.check()

    def test_recompute_private_rows_even_with_matching_hash_and_receipt(self):
        rows = [json.loads(line) for line in gzip.decompress(self.power.read_bytes()).splitlines()]
        for change in ({"address": rows[-2]["address"]}, {"fetched_block": 1234},
                       {"power": "0"}, {"upline1": "TEST_SECRET"}):
            with self.subTest(change=change):
                values = rows[:-1] + [{**rows[-1], **change}]
                raw = "".join(json.dumps(r, separators=(",", ":")) + "\n" for r in values)
                self.power.write_bytes(gzip.compress(raw.encode()))
                manifest = json.loads(self.base.files["manifest.json"])
                manifest["files"][self.power.name] = dict(bytes=self.power.stat().st_size,
                                                         sha256=sha256(self.power))
                atomic_json(self.archive / "manifest.json", manifest)
                self.store(read_snapshot(self.archive), self.main_receipt)
                self.check()

    def test_rebuild_ranking_even_with_matching_counts_and_checksums(self):
        public = json.loads(self.base.files["public.json"])
        public["rows"][0]["address"] = account(1)
        path = self.archive / "public.json"
        atomic_json(path, public)
        manifest = json.loads(self.base.files["manifest.json"])
        manifest["files"][path.name] = dict(bytes=path.stat().st_size, sha256=sha256(path))
        atomic_json(self.archive / "manifest.json", manifest)
        self.store(read_snapshot(self.archive), self.main_receipt)
        self.check()

    def test_transport_failure_never_persists_diagnostic_contents(self):
        self.client._head.side_effect = RuntimeError("TEST_SECRET")
        self.check()

    def test_overlap_does_not_touch_remote_or_replace_status(self):
        self.check("complete")
        saved = self.status.read_bytes()
        self.client.reset_mock()
        with (self.state / "restore-drill.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.check("busy")
        self.assertEqual(self.status.read_bytes(), saved)
        self.client._head.assert_not_called()


if __name__ == "__main__":
    unittest.main()
