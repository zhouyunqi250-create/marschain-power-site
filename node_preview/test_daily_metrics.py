"""Offline coverage of independent, append-only 08:00 aggregate backups."""
from __future__ import annotations

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from node_preview import daily_metrics as dm
from node_preview.holder_ranking import SYSTEM_ADDRESS

DAY = dm.DAY
TARGET = 20_000 * DAY
BLOCK = 1000
HASH = "0x" + "ab" * 32
OK = {"verified": True, "commit": "c" * 40}
UNIT = 10**18 + 1


class DailyMetricsTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.state = self.root / "state"
        self.state.mkdir()
        self.folder = self.state / "daily-metrics"
        self.config = dm.Config("offline/test")
        self.receipts = self.state / "github-backup" / self.config.identity()
        self.bases = {}
        self.mock(dm.Config, "environment", return_value=self.config)
        self.mock(dm, "RestTransport", side_effect=AssertionError("unexpected transport"))
        self.client = self.mock(dm, "GitTransport").return_value
        self.client.publish.return_value = OK
        self.client.verify.return_value = {"verified": True}
        self.read = self.mock(dm, "read_snapshot", side_effect=lambda path: self.bases[path])
        self.mock(dm, "RPC")
        self.block = self.mock(dm, "cutoff_block", side_effect=lambda rpc, target: (
            {"number": hex(BLOCK), "hash": HASH, "timestamp": hex(target - 3)}, None))
        self.collect = self.mock(dm, "collect_snapshot", side_effect=self.census)
        self.clock = self.mock(dm.time, "time", return_value=TARGET + 150)
        self.db = sqlite3.connect(self.state / "preview.sqlite3")
        self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE preview_metric_cutoff_samples "
                        "(kind TEXT,cutoff INTEGER,received_at INTEGER,payload TEXT,"
                        "provenance TEXT,PRIMARY KEY(kind,cutoff))")
        self.sample()

    def mock(self, obj, name, **kwargs):
        p = patch.object(obj, name, **kwargs)
        self.addCleanup(p.stop)
        return p.start()

    def sample(self, target=TARGET, offset=8, **changes):
        stamp = target + offset
        proof = dict(source=dm.EXPLORER_API + "/stats", exact_cutoff=False,
                     timing_status="sampled_near_cutoff", received_at=stamp,
                     cutoff_timestamp=target, offset_seconds=offset)
        proof.update(changes)
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO preview_metric_cutoff_samples "
                            "VALUES ('official_stats', ?, ?, ?, ?)",
                            (target, stamp, json.dumps({"total_wallets": 300001, "other": "PRIVATE"}),
                             json.dumps(proof)))

    def census(self, sources, *, pinned_block, max_seconds):
        self.assertEqual(len(sources), 2)
        number, block_hash, stamp = pinned_block
        public = {
            "meta": dict(public_schema=2, complete=True, network_complete=False,
                         system_balances_excluded=True, share_denominator_scope="indexed_non_system_addresses",
                         share_denominator_wei=str(300 * UNIT), address_count=301, ranking_address_count=300,
                         block_number=number, block_hash=block_hash, block_timestamp=stamp,
                         created_at=int(self.clock.return_value)),
            "systems": [{"address": SYSTEM_ADDRESS, "kind": "system"}],
            "rows": [dict(rank=i, address=f"0x{i:040x}", balance_wei=str(UNIT), kind="wallet")
                     for i in range(1, 101)],
        }
        return {"public": public, "private": {"raw_rows": "PRIVATE"},
                "receipt": {"sources": [{"invalid_rows": 0, "address_count": 150}] * 2,
                            "system_balance_query_count": 0}}

    def main_receipt(self, target=TARGET, verified=True):
        day = dm.archive_name(target)
        base = dm.Snapshot(day, target, BLOCK, HASH, {
            "manifest.json": json.dumps({"source_block_timestamp": target - 3}).encode(),
            "public.json": b'{"rows":[]}'})
        self.bases[self.root / "archives" / day] = base
        path = self.receipts / f"{day}.json"
        dm.atomic_json(path, {**OK, "verified": verified, "inventory": base.inventory()})
        return path

    def cycle(self, publish=False, now=TARGET + 150):
        self.clock.return_value = now
        status = dm.run(self.root, publish=publish, now=now)
        self.assertFalse(status["private_exports_uploaded"])
        return status

    @staticmethod
    def key(name, target=TARGET):
        return f"{dm.archive_name(target)}/{name}"

    def test_wait_for_closest_sample_and_never_write_partial_results(self):
        for delta in (30, 90):
            status = self.cycle(now=TARGET + delta)
            self.assertEqual(status["pending"], [self.key(dm.ADDRESS)])
            self.assertFalse((self.folder / self.key(dm.ADDRESS)).exists())
        self.sample(offset=1)
        self.assertEqual(self.cycle()["completed"], [self.key(dm.ADDRESS)])
        self.assertEqual(json.loads((self.folder / self.key(dm.ADDRESS)).read_bytes())["offset_seconds"], 1)
        self.collect.assert_called_once()

    def test_missed_historical_holder_does_not_block_next_day(self):
        self.collect.side_effect = RuntimeError("historical state unavailable")
        self.assertEqual(len(self.cycle()["failures"]), 1)
        self.collect.side_effect = self.census
        self.sample(TARGET + DAY)
        s = self.cycle(now=TARGET + DAY + 150)
        self.assertEqual(s["state"], "complete")
        self.assertEqual([item["file"] for item in s["historical_gaps"]], [self.key(dm.HOLDERS)])
        self.assertEqual(len(s["completed"]), 2)
        self.assertEqual(self.collect.call_count, 2)

    def test_late_first_start_skips_only_first_holder_then_both_next_day(self):
        late = TARGET + dm.CAPTURE_WINDOW + 1
        self.assertEqual(self.cycle(now=late)["completed"], [self.key(dm.ADDRESS)])
        self.collect.assert_not_called()
        tomorrow = TARGET + DAY
        self.sample(tomorrow)
        status = self.cycle(now=tomorrow + 150)
        self.assertEqual(status["failures"], [])
        self.assertCountEqual(status["completed"], [self.key(n, tomorrow) for n in (dm.ADDRESS, dm.HOLDERS)])
        self.assertFalse((self.folder / self.key(dm.HOLDERS)).exists())
        self.collect.assert_called_once()
        self.assertEqual(self.collect.call_args.kwargs["pinned_block"], (BLOCK, HASH, tomorrow - 3))
        self.main_receipt()
        self.main_receipt(tomorrow)
        result = self.cycle(True, tomorrow + 200)
        self.assertEqual(result["state"], "complete")
        self.assertEqual(len(result["completed"]), 3)
        self.assertNotIn(self.key(dm.HOLDERS), result["completed"])

    def test_missing_or_unverified_primary_never_uploads(self):
        self.assertEqual(self.cycle()["state"], "complete")
        status = self.cycle(True)
        self.assertEqual(status["state"], "pending")
        self.assertEqual(len(status["pending"]), 2)
        self.read.assert_not_called()
        self.assertEqual(self.cycle(True, TARGET + dm.GRACE)["state"], "error")
        self.main_receipt(verified=False)
        self.assertEqual(len(self.cycle(True, TARGET + dm.GRACE)["failures"]), 2)
        self.client.publish.assert_not_called()
        self.client.verify.assert_not_called()

    def test_only_aggregates_sent_and_repeat_does_not_rewrite_or_recollect(self):
        main = self.main_receipt()
        original = main.read_bytes()
        self.assertEqual(self.cycle()["state"], "complete")
        self.assertEqual(self.cycle(True)["state"], "complete")
        self.assertEqual(self.client.publish.call_count, 2)
        files = {}
        for call in self.client.publish.call_args_list:
            snap = call.args[0]
            self.assertEqual(len(snap.files), 1)
            name, raw = next(iter(snap.files.items()))
            self.assertEqual(raw, (self.folder / self.key(name)).read_bytes())
            self.assertNotIn(b"PRIVATE", raw)
            self.assertNotIn(b"balance_wei", raw)
            self.assertNotIn(SYSTEM_ADDRESS.encode(), raw)
            files[name] = json.loads(raw)
        self.assertEqual(set(files), {dm.ADDRESS, dm.HOLDERS})
        self.assertEqual(files[dm.ADDRESS], dict(schema=1, target_timestamp=TARGET,
            source=dm.EXPLORER_API + "/stats", exact_cutoff=False, received_at=TARGET + 8,
            offset_seconds=8, total_wallets=300001))
        self.assertEqual(files[dm.HOLDERS], dict(schema=1, target_timestamp=TARGET, block_number=BLOCK,
            block_hash=HASH, block_timestamp=TARGET - 3, collected_at=TARGET + 150, row_count=100,
            excluded_systems=True, scope="indexed_non_system_addresses", indexed_count=300,
            top100_total_wei=str(100 * UNIT), share_denominator_wei=str(300 * UNIT),
            top100_share_percent="33.33333333"))
        self.assertEqual(self.cycle(now=TARGET + 300)["completed"], [])
        self.assertEqual(self.cycle(True, TARGET + 300)["already_verified"], 2)
        self.assertEqual(self.client.publish.call_count, 2)
        self.client.verify.assert_not_called()
        self.collect.assert_called_once()
        self.assertEqual(original, main.read_bytes())

    def test_reverify_previous_day_without_reuploading(self):
        self.main_receipt()
        self.cycle()
        self.assertEqual(self.cycle(True)["state"], "complete")
        tomorrow = TARGET + DAY
        self.sample(tomorrow)
        self.main_receipt(tomorrow)
        self.cycle(now=tomorrow + 150)
        status = self.cycle(True, tomorrow + 200)
        self.assertEqual(status["state"], "complete")
        self.assertEqual(self.client.publish.call_count, 4)
        self.assertEqual(self.client.verify.call_count, 2)
        self.assertEqual([c.args[0] for c in self.client.verify.call_args_list],
                         [c.args[0] for c in self.client.publish.call_args_list[:2]])

    def test_one_publish_failure_retries_identical_bytes_only(self):
        self.main_receipt()
        self.cycle()
        self.client.publish.side_effect = [TimeoutError("PRIVATE"), OK, OK]
        first = self.cycle(True)
        self.assertEqual(first["completed"], [self.key(dm.ADDRESS)])
        self.assertEqual(first["failures"], [{"file": self.key(dm.HOLDERS), "error": "TimeoutError"}])
        self.assertFalse((self.receipts / f"{dm.archive_name(TARGET)}.{dm.HOLDERS}").exists())
        retry = self.cycle(True, TARGET + dm.GRACE)
        self.assertEqual(retry["completed"], [self.key(dm.HOLDERS)])
        self.assertEqual(retry["already_verified"], 1)
        calls = self.client.publish.call_args_list
        self.assertEqual(len(calls), 3)
        self.assertEqual(calls[0].args[0].files, calls[2].args[0].files)
        self.collect.assert_called_once()

    def test_pruned_holder_keeps_address_and_never_substitutes_live_state(self):
        self.collect.side_effect = RuntimeError("historical state unavailable")
        status = self.cycle()
        self.assertEqual(status["completed"], [self.key(dm.ADDRESS)])
        self.assertEqual(status["failures"][0]["error"], "historical_state_unavailable")
        status = self.cycle(now=TARGET + dm.CAPTURE_WINDOW)
        self.assertEqual(status["failures"][0]["error"], "missed_holder_cutoff")
        self.collect.assert_called_once()
        self.assertFalse((self.folder / self.key(dm.HOLDERS)).exists())

    def test_wrong_block_hash_number_or_time_stops_holder_only(self):
        self.main_receipt()
        self.cycle()
        path = self.folder / self.key(dm.HOLDERS)
        original = json.loads(path.read_bytes())
        for changes in ({"block_hash": "0x" + "cd" * 32}, {"block_number": BLOCK + 1},
                        {"block_timestamp": TARGET - 4}):
            with self.subTest(changes=changes):
                dm.atomic_json(path, {**original, **changes})
                status = self.cycle(True)
                self.assertEqual(status["failures"], [
                    {"file": self.key(dm.HOLDERS), "error": "holder_cutoff_block_mismatch"}])
        self.client.publish.assert_called_once()
        self.assertEqual(set(self.client.publish.call_args.args[0].files), {dm.ADDRESS})

    def test_tampering_before_and_after_receipt_cannot_replace_archive(self):
        self.main_receipt()
        self.cycle()
        path = self.folder / self.key(dm.ADDRESS)
        original = path.read_bytes()
        data = json.loads(original)
        path.write_bytes(original.replace(b'{', b'{"schema":1,', 1))
        self.assertEqual(self.cycle(True)["failures"][0]["error"], "invalid_summary_bytes")
        dm.atomic_json(path, {**data, "rows": []})
        self.assertEqual(self.cycle(True)["failures"][0]["error"], "invalid_address_sample")
        path.write_bytes(original)
        self.assertEqual(self.cycle(True)["state"], "complete")
        dm.atomic_json(path, {**data, "total_wallets": 300002})
        self.assertEqual(self.cycle(True)["state"], "error")
        self.assertEqual(self.client.publish.call_count, 2)
        self.client.verify.assert_not_called()

    def test_bad_sample_does_not_block_holder_and_can_be_retried(self):
        for bad in ({"offset": 91}, {"exact_cutoff": True}, {"source": "wrong"},
                    {"offset_seconds": 0}, {"received_at": TARGET - 1}):
            with self.subTest(bad=bad):
                self.sample(**bad)
                status = self.cycle()
                self.assertEqual([f["file"] for f in status["failures"]], [self.key(dm.ADDRESS)])
                self.assertFalse((self.folder / self.key(dm.ADDRESS)).exists())
        self.sample(offset=-90)
        self.assertEqual(self.cycle()["completed"], [self.key(dm.ADDRESS)])
        self.collect.assert_called_once()


if __name__ == "__main__":
    unittest.main()
