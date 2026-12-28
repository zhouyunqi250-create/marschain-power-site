"""Offline report retention checks; no RPC, HTTP, browser, or formal-state writes."""
import copy
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from node_preview import share_report as report
from node_preview.report_burn import read_quote, validate_quote
from node_preview.emission import MODEL_VERSION, block_reward_wei
from node_preview.holder_ranking import SYSTEM_ADDRESS
from node_preview.metrics import MetricStore


NOW = 1793296080
CUTOFF = NOW // report.DAY * report.DAY
HASH = "0x" + "a" * 64


def fixture():
    node = {"state": "ready", "source_block": 10000, "source_block_hash": HASH,
            "source_block_timestamp": NOW - 30, "generated_at": NOW,
            "version": "test-snapshot"}
    meta = {"generated_at": NOW, "node_preview": node,
            "statistics_window_end_timestamp": CUTOFF,
            "network_total_power": 100000, "network_total_burned_tokens": 2000000000000000000,
            "network_current_price": 0.01, "network_highest_price": 0.02,
            "network_total_circulation_tokens": 3000000000000000000,
            "explorer_total_addresses": 300000, "power_required_per_mars_daily": 3000000.5,
            "emission_model_status": "verified", "emission_reference_block": 10000,
            "emission_reference_timestamp": NOW - 30,
            "preview_metric_sources": {}}
    for field in report._OFFICIAL_FIELDS:
        meta["preview_metric_sources"][field] = {"source": "official", "status": "ok", "fetched_at": NOW - 20}
    for field in ("network_total_power", "network_total_burned_tokens", "emission"):
        meta["preview_metric_sources"][field] = {"source": "node", "status": "ok", "block": 10000}
    holders = {
        "meta": {"public_schema": 2, "complete": True, "network_complete": False,
                 "system_balances_excluded": True, "share_denominator_scope": "indexed_non_system_addresses",
                 "block_number": 10000, "block_hash": HASH, "block_timestamp": NOW - 30,
                 "created_at": NOW - 25, "address_count": 101, "ranking_address_count": 100,
                 "share_denominator_wei": "100"},
        "systems": [{"address": SYSTEM_ADDRESS, "kind": "system"}],
        "rows": [{"rank": rank, "address": f"0x{rank:040x}", "balance_wei": "1", "kind": "wallet"}
                 for rank in range(1, 101)],
    }
    payload = {"meta": meta, "rows": [{"power": str(1000 - index), "address": "PRIVATE"} for index in range(100)],
               "holders": holders}
    status = {"state": "verified_node_window", "frozen_end_timestamp": CUTOFF, "expected_end_timestamp": CUTOFF}
    frozen = {**node, "state": "frozen", "source_block": 9999,
              "source_block_timestamp": CUTOFF - 2, "target_timestamp": CUTOFF}
    dm = {"node_preview": frozen, "preview_daily_status": status,
          "statistics_window_start_timestamp": CUTOFF - report.DAY,
          "statistics_window_end_timestamp": CUTOFF,
          "statistics_window_new_power": -10, "statistics_window_burned_tokens": 3,
          "statistics_window_active_wallet_address_count": 10,
          "statistics_window_new_candidate_address_count": 1,
          "statistics_window_active_transactions_seen": 10,
          "statistics_window_transaction_volume_wei": 5,
          "statistics_window_end_total_power": 99990,
          "network_total_power": 99990, "network_total_burned_tokens": 10,
          # Incomplete optional historic comparisons must not freeze the report.
          "period_7d_new_candidate_address_count": None,
          "period_30d_new_candidate_address_display": "暂无可比采样",
          "preview_metric_sources": {key: {"source": "node", "status": "ok", "block": 9999}
                                     for key in ("network_total_power", "network_total_burned_tokens")}}
    for name, stamp in (("start", CUTOFF - report.DAY), ("end", CUTOFF)):
        dm[f"statistics_window_{name}_local"] = report.datetime.fromtimestamp(
            stamp + 8 * 3600, report.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    manifest = {"state": "complete", "complete_for_known_addresses": True,
                "target_timestamp": CUTOFF, "daily_statistics_cutoff": CUTOFF,
                "daily_statistics_status": status, "source_block": 9999,
                "source_block_hash": HASH, "source_block_timestamp": CUTOFF - 2}
    return payload, {"meta": dm}, manifest


class ReportCacheTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        (self.root / "state").mkdir()
        self.payload, self.public, self.manifest = fixture()
        self.archive = self.root / "archives" / report.datetime.fromtimestamp(
            CUTOFF, report.timezone.utc).strftime("%Y%m%d-0800")
        self.archive.mkdir(parents=True)
        raw = json.dumps(self.public, ensure_ascii=False).encode()
        (self.archive / "public.json").write_bytes(raw)
        self.manifest["files"] = {"public.json": {"sha256": hashlib.sha256(raw).hexdigest()}}
        (self.archive / "manifest.json").write_text(json.dumps(self.manifest))
        self.cache = self.root / "state" / report._REPORT_CACHE_NAME
        self.clock = patch.object(report.time, "time", return_value=NOW)
        self.clock.start()
        report._ARCHIVE_CACHE.clear()

    def tearDown(self):
        self.clock.stop()
        self.temporary.cleanup()
        report._ARCHIVE_CACHE.clear()

    def build(self, payload=None, now=NOW, *, address_samples=None):
        with patch.object(report.time, "time", return_value=now):
            return report.build_share_report(self.root, self.payload if payload is None else payload,
                                             address_samples=address_samples)

    def assertRetained(self, result, original, now):
        expected = copy.deepcopy(original)
        expected.update(state="retained", retained_at=now, assembled_at=now)
        self.assertEqual(result, expected)

    def stale(self):
        payload = copy.deepcopy(self.payload)
        payload["meta"]["emission_reference_block"] = 9999
        return payload

    def rewrite_cache(self, bundle):
        self.cache.write_bytes(report._canonical({"schema": 1,
            "sha256": hashlib.sha256(report._canonical(bundle)).hexdigest(), "bundle": bundle}))

    def test_ordinary_burn_fixed_block_quote_and_recovery(self):
        def word(n):
            return "0x" + format(n, "064x")
        rpc = Mock()
        node = self.payload["meta"]["node_preview"]
        block = dict(number=hex(10000), timestamp=hex(NOW - 30), hash=HASH, parentHash=HASH, transactions=[])
        results = [hex(890), block, word(100000), word(188), word(75),
                   word(1)+word(2026)[2:]+word(40)[2:], word(0), word(1)]
        rpc.batch.return_value = results
        initial = report.build_share_report(self.root, self.payload, burn_rpc=rpc)
        q = initial["live"]["burn_quote"]
        self.assertTrue(q["paused"])
        self.assertEqual(q["power"], "1")
        self.assertEqual(q["block_hash"], HASH)
        self.assertEqual(rpc.batch.call_args.args[0][-1][1][0]["data"], "0xe2475cda"+format(10**18, "064x"))
        self.assertTrue(all(call[1][-1] == hex(10000) for call in rpc.batch.call_args.args[0][2:]))
        rpc.batch.side_effect = TimeoutError()
        same = report.build_share_report(self.root, self.payload, burn_rpc=rpc)
        self.assertEqual(same["live"]["burn_quote"], q)
        self.assertRetained(self.build(self.stale(), now=NOW+60), initial, NOW+60)
        node["source_block_hash"] = "0x"+"b"*64
        with patch.object(report.time, "time", return_value=NOW+61):
            newer = report.build_share_report(self.root, self.payload, burn_rpc=rpc)
        self.assertEqual(newer["state"], "ready")
        self.assertNotIn("burn_quote", newer["live"])

    def test_ordinary_burn_halving_and_bad_provenance(self):
        def word(n):
            return "0x" + format(n, "064x")
        rpc = Mock()
        h, total = 8760975, 62870877359833440
        block = dict(number=hex(h), timestamp=hex(NOW-30), hash=HASH, parentHash=HASH, transactions=[])
        meta = dict(network_total_power=str(total), node_preview=dict(source_block=h, source_block_hash=HASH,
                    source_block_timestamp=NOW-30))
        results = [hex(890), block, word(total), word(188), word(75), word(0)+word(2026)[2:]+word(40)[2:],
                   word(0), word(2282626)]
        rpc.batch.return_value = results
        q = read_quote(rpc, meta)
        self.assertFalse(q["paused"])
        for bad in [dict(block=h+1),dict(power="1997600"),dict(total=str(total+1)),dict(paused=1),
                    dict(extra=1),dict(pool_wei="0")]:
            with self.assertRaises(ValueError):
                validate_quote({**q, **bad}, meta)
        for i, bad in [(0, "0x1"),(1, dict(block, hash="0x"+"b"*64)),(2,word(total+1)),
                       (3,word(0)),(6,word(2)),(7,word(1997600))]:
            rpc.batch.return_value = [bad if j==i else value for j,value in enumerate(results)]
            with self.assertRaises(ValueError):
                read_quote(rpc,meta)

    def test_complete_saved_and_failure_preserves_the_entire_original(self):
        first = self.build()
        self.assertEqual(first["state"], "ready")
        self.assertTrue(self.cache.is_file())
        self.assertNotIn("PRIVATE", self.cache.read_text())
        self.assertEqual(first["live"]["meta"]["network_total_burned_tokens"], "2000000000000000000")
        self.assertRetained(self.build(self.stale(), NOW + 60), first, NOW + 60)

    def test_season_uses_its_own_snapshot_and_is_recomputed_after_cache_recovery(self):
        self.payload["meta"].update(emission_model_version=MODEL_VERSION,
                                    emission_block_reward_wei=block_reward_wei(10000))
        first = self.build()
        season = first["season"]
        meta = first["live"]["meta"]
        self.assertEqual(season["target"], report.TARGET_TIMESTAMP)
        self.assertEqual(season["snapshot"], NOW)
        self.assertEqual(season["christmasRate"], report.christmas_forecast(meta)["burn_per_power"])
        self.assertEqual(season["currentRate"], report.oracle_burn_forecast(meta)["burn_per_power"])
        self.assertIsInstance(meta["emission_block_reward_wei"], str)
        self.assertNotIn("season", json.loads(self.cache.read_bytes())["bundle"])

        self.cache.unlink()
        latest = self.root / "site/data/latest.json"
        latest.parent.mkdir(parents=True)
        latest.write_text(json.dumps({"share_report": {**first, "season": {"christmasRate": 999}}}))
        updated = self.stale()
        updated["meta"]["network_total_circulation_tokens"] *= 2
        self.assertRetained(self.build(updated, NOW + 60), first, NOW + 60)
        self.assertNotIn("season", json.loads(self.cache.read_bytes())["bundle"])

        ended = self.build(updated, report.TARGET_TIMESTAMP)
        self.assertEqual(ended["state"], "retained")
        self.assertNotIn("season", ended)

    def test_season_missing_or_invalid_anchor_does_not_block_the_report(self):
        old = self.build()
        self.assertEqual(old["state"], "ready")
        self.assertNotIn("season", old)
        self.payload["meta"].update(emission_model_version=MODEL_VERSION, emission_block_reward_wei=1)
        invalid = self.build()
        self.assertEqual(invalid["state"], "ready")
        self.assertNotIn("season", invalid)

    def test_restart_cross_day_and_missing_archive_retain_original_clock_and_window(self):
        first = self.build()
        report._ARCHIVE_CACHE.clear()
        (self.archive / "manifest.json").unlink()
        self.assertRetained(self.build(self.stale(), NOW + report.DAY), first, NOW + report.DAY)

    def test_recovery_replaces_cache_with_complete_fresh_report(self):
        first = self.build()
        next_payload = copy.deepcopy(self.payload)
        next_payload["meta"]["generated_at"] = NOW + 60
        next_payload["meta"]["network_current_price"] = 0.011
        recovered = self.build(next_payload, NOW + 60)
        self.assertEqual(recovered["state"], "ready")
        self.assertNotEqual(recovered["retrieved_at"], first["retrieved_at"])
        self.assertEqual(recovered["live"]["meta"]["network_current_price"], 0.011)
        self.assertRetained(self.build(self.stale(), NOW + 120), recovered, NOW + 120)

    def test_no_cache_and_bad_current_bundle_waits(self):
        self.assertEqual(self.build(self.stale())["state"], "waiting_for_settlement")
        self.assertFalse(self.cache.exists())

    def test_zero_official_values_and_missing_optional_period_addresses_are_valid(self):
        for field in report._OFFICIAL_FIELDS:
            self.payload["meta"][field] = 0
        fresh = self.build()
        self.assertEqual(fresh["state"], "ready")
        self.assertIsNone(fresh["daily"]["meta"]["period_7d_new_candidate_address_count"])

    def test_period_address_values_recovered_into_share_report_from_current_snapshot(self):
        meta = self.payload["meta"]
        meta.update({
            "period_7d_start_timestamp": CUTOFF - 7 * report.DAY,
            "period_7d_end_timestamp": CUTOFF,
            "period_7d_new_candidate_address_count": 17,
            "period_7d_new_candidate_address_estimated": False,
            "period_7d_new_candidate_address_display": "17个",
            "period_7d_complete": True,
            "period_30d_start_timestamp": CUTOFF - 30 * report.DAY,
            "period_30d_end_timestamp": CUTOFF,
            "period_30d_new_candidate_address_count": 80,
            "period_30d_new_candidate_address_estimated": True,
            "period_30d_new_candidate_address_display": "约80个",
            "period_30d_complete": True,
        })
        result = self.build()
        daily = result["daily"]["meta"]
        self.assertEqual(daily["period_7d_new_candidate_address_count"], 17)
        self.assertEqual(daily["period_7d_new_candidate_address_display"], "17个")
        self.assertEqual(daily["period_30d_new_candidate_address_count"], 80)
        self.assertTrue(daily["period_30d_new_candidate_address_estimated"])
        self.assertEqual(daily["period_30d_new_candidate_address_display"], "约80个")

    def test_bad_node_model_and_rank_keep_old_complete(self):
        first = self.build()
        cases = [
            ("emission", lambda p: p["meta"].update(emission_reference_block=9999)),
            ("rank", lambda p: p["rows"][0].update(power="999999999")),
            ("node", lambda p: p["meta"]["node_preview"].update(source_block_timestamp=NOW - 301)),
            ("node source", lambda p: p["meta"]["preview_metric_sources"]["network_total_power"].update(block=9999)),
        ]
        for name, mutate in cases:
            with self.subTest(name=name):
                invalid = copy.deepcopy(self.payload)
                mutate(invalid)
                self.assertRetained(self.build(invalid), first, NOW)

    def test_bad_official_value_retains_only_that_field(self):
        first = self.build()
        field = "network_current_price"
        invalid = copy.deepcopy(self.payload)
        invalid["meta"].update(generated_at=NOW + 60, network_current_price="nan", network_total_power=110000)
        recovered = self.build(invalid, NOW + 60)
        self.assertEqual(recovered["state"], "ready")
        live = recovered["live"]["meta"]
        self.assertEqual(live["network_total_power"], 110000)
        self.assertEqual(live[field], first["live"]["meta"][field])
        self.assertEqual(live["preview_metric_sources"][field],
                         {**first["live"]["meta"]["preview_metric_sources"][field], "status": "stale"})

    def test_daily_addresses_wait_for_two_valid_cutoff_receipts(self):
        key = "statistics_window_new_candidate_address_count"
        self.public["meta"][key] = None
        raw = json.dumps(self.public).encode()
        (self.archive / "public.json").write_bytes(raw)
        self.manifest["files"]["public.json"]["sha256"] = hashlib.sha256(raw).hexdigest()
        (self.archive / "manifest.json").write_text(json.dumps(self.manifest))

        store = MetricStore(self.root / "state" / "preview.sqlite3")
        start = CUTOFF - report.DAY
        store._sample_official_stats({"totalAddresses": 291428}, {"status": "ok", "fetched_at": CUTOFF})
        store._sample_official_stats({"totalAddresses": 291300}, {"status": "ok", "fetched_at": start + 144})
        missing = self.build(address_samples=store.report_address_samples)
        self.assertEqual(missing["state"], "ready")
        self.assertIsNone(missing["daily"]["meta"][key])
        self.assertNotIn("address_samples", missing["daily_evidence"])

        store._sample_official_stats({"totalAddresses": 291280}, {"status": "ok", "fetched_at": start})
        recovered = self.build(address_samples=store.report_address_samples)
        self.assertEqual(recovered["state"], "ready")
        self.assertEqual(recovered["daily"]["meta"][key], 148)
        self.assertEqual(recovered["daily_evidence"]["address_samples"], {
            "start_total": 291280, "end_total": 291428,
            "start_received_at": start, "end_received_at": CUTOFF,
        })

    def test_old_ok_source_without_complete_cache_is_not_publishable(self):
        self.payload["meta"]["preview_metric_sources"]["network_current_price"]["fetched_at"] = NOW - 301
        self.assertEqual(self.build()["state"], "waiting_for_settlement")
        self.assertFalse(self.cache.exists())

    def test_cache_bad_hash_truncated_or_oversized_never_returns_partial(self):
        first = self.build()
        for content in (b'{"schema":1}', b'{"schema":1,', b'x' * (report.MAX_PUBLIC_BYTES + 1)):
            with self.subTest(length=len(content)):
                self.cache.write_bytes(content)
                self.assertEqual(self.build(self.stale())["state"], "waiting_for_settlement")
        self.rewrite_cache(first)
        doc = json.loads(self.cache.read_text())
        doc["bundle"]["live"]["meta"]["network_current_price"] = 9
        self.cache.write_text(json.dumps(doc))
        self.assertEqual(self.build(self.stale())["state"], "waiting_for_settlement")

    def test_cache_semantics_and_public_whitelist_checked_even_when_hash_matches(self):
        first = self.build()
        for mutate in (
            lambda b: b["live"]["meta"]["preview_metric_sources"]["network_current_price"].update(source="snapshot"),
            lambda b: b["live"]["rows"][0].update(address="PRIVATE"),
            lambda b: b["daily"]["meta"].update(private_database="PRIVATE"),
            lambda b: b["daily_evidence"].update(target_timestamp=CUTOFF - report.DAY),
        ):
            invalid = copy.deepcopy(first)
            mutate(invalid)
            self.rewrite_cache(invalid)
            self.assertEqual(self.build(self.stale())["state"], "waiting_for_settlement")

    def test_cache_symlink_not_read_or_overwritten(self):
        original = self.build()
        external = self.root / "external.json"
        self.cache.rename(external)
        before = external.read_bytes()
        self.cache.symlink_to(external)
        self.assertEqual(self.build(self.stale())["state"], "waiting_for_settlement")
        self.assertEqual(self.build(), original)
        self.assertTrue(self.cache.is_symlink())
        self.assertEqual(external.read_bytes(), before)

    def test_write_failure_does_not_block_fresh_complete_report_or_main_ranking(self):
        with patch.object(report, "_save_complete", side_effect=OSError("disk full")):
            self.assertEqual(self.build()["state"], "ready")

    def test_cold_start_imports_existing_public_latest_without_changing_its_contents(self):
        first = self.build()
        self.cache.unlink()
        data = self.root / "site/data"
        data.mkdir(parents=True)
        latest = data / "latest.json"
        latest.write_text(json.dumps({"share_report": first}))
        before = latest.read_bytes()
        self.assertRetained(self.build(self.stale(), NOW + 60), first, NOW + 60)
        self.assertEqual(latest.read_bytes(), before)
        self.assertTrue(self.cache.exists())

    def test_isolated_preview_cache_stays_under_own_root(self):
        preview = self.root / "isolated"
        (preview / "state").mkdir(parents=True)
        result = report.build_share_report(self.root, self.payload, cache_root=preview)
        self.assertEqual(result["state"], "ready")
        self.assertFalse(self.cache.exists())
        self.assertTrue((preview / "state" / report._REPORT_CACHE_NAME).is_file())


if __name__ == "__main__":
    unittest.main()
