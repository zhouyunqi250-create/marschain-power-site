"""A receipt may reach disk seconds before a minute snapshot is built."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import tempfile
import unittest

from node_preview import exchange_quotes as market


def stamp(value):
    return value.isoformat(timespec="milliseconds")


class PublicationMarketTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        state = self.root / 'state'
        state.mkdir()
        self.path = state / market.SNAPSHOT_FILE
        self.receipt = state / market.ASTER_GITHUB_FILE
        self.now = datetime.now(timezone.utc) - timedelta(seconds=1)
        self.checked = self.now - timedelta(seconds=30)
        self.snapshot = {"schema": 1, "checked_at": stamp(self.checked), "quotes": [
            self.quote(name, self.now - timedelta(seconds=120) if name == 'Aster' else self.checked)
            for name in market.MARKETS]}
        self.path.write_text(json.dumps(self.snapshot))
        self.save(self.now)

    def quote(self, name, instant):
        value = {key: market._unavailable(name)[key] for key in market.PUBLIC_QUOTE_FIELDS}
        value.update(status="ok", price_usdt="0.01", source_at=stamp(instant), received_at=stamp(instant),
                     depth_status="ok", depth_source_at=stamp(instant), depth_received_at=stamp(instant),
                     buy_depth_mars="1", sell_depth_mars="2", depth_group="0.01",
                     buy_depth_levels=1, sell_depth_levels=1)
        return value

    def save(self, instant, **changes):
        quote = self.quote("Aster", instant)
        quote.update(changes)
        item = {"schema": 1, "slot": int(instant.timestamp()) // 120 * 120,
                "checked_at": stamp(instant), "request_commit": "b" * 40, "quote": quote}
        self.receipt.write_text(json.dumps(item))
        return quote

    def test_new_receipt_without_waiting_for_other_venues(self):
        fresh = self.save(self.now, price_usdt="0.02", buy_depth_mars="3")
        result = market.load_publication_snapshot(self.root)
        self.assertEqual(result, {**self.snapshot, "quotes": [*self.snapshot["quotes"][:2], fresh]})
        self.assertEqual(market.load_public_snapshot(self.root), self.snapshot)

    def test_previous_depth_survives_out_of_order_book(self):
        self.save(self.now, depth_source_at=stamp(self.now - timedelta(seconds=140)))
        changed = market.load_publication_snapshot(self.root)["quotes"][-1]
        self.assertEqual(changed["depth_status"], "retained")
        self.assertEqual(changed["depth_source_at"], self.snapshot["quotes"][-1]["depth_source_at"])
        self.assertEqual(changed["received_at"], stamp(self.now))

    def test_stale_or_older_receipt_cannot_roll_back_public_data(self):
        for seconds in (135, 240):
            self.save(self.now - timedelta(seconds=seconds))
            self.assertEqual(market.load_publication_snapshot(self.root), self.snapshot)
        self.save(self.now, source_at=stamp(self.now - timedelta(seconds=130)), price_usdt="0.09")
        saved = market.load_publication_snapshot(self.root)["quotes"][-1]
        original = self.snapshot["quotes"][-1]
        self.assertEqual(saved["source_at"], original["source_at"])
        self.assertEqual(saved["price_usdt"], original["price_usdt"])
        self.assertEqual(saved["status"], "retained")
        self.assertEqual(saved["depth_source_at"], stamp(self.now))
        self.assertEqual(saved["depth_status"], "ok")

    def test_incomplete_receipt_preserves_previous_snapshot(self):
        for bad in ('{', '{}', 'x' * (market.MAX_SNAPSHOT_BYTES + 1)):
            self.receipt.write_text(bad)
            self.assertEqual(market.load_publication_snapshot(self.root), self.snapshot)
        self.receipt.unlink()
        self.assertEqual(market.load_publication_snapshot(self.root), self.snapshot)

    def publish(self, now):
        result = market.load_publication_snapshot(self.root, now=now)
        self.assertEqual(market.validate_public_snapshot(result, now=now), result)
        output = self.root / 'site/data/latest.json'
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps({"exchange_quotes": result}))
        return result["quotes"]

    def test_expired_overlay_survives_poll_outage_restart_and_recovery(self):
        latest = self.save(self.now, price_usdt="0.02", buy_depth_mars="3")
        self.assertEqual(self.publish(self.now)[-1], latest)
        for seconds in (151, 181, 300, 7200):
            with self.subTest(seconds=seconds):
                frozen = self.publish(self.now + timedelta(seconds=seconds))
                self.assertEqual(frozen[-1], {**latest, "status": "retained", "depth_status": "retained"})
                self.assertTrue(all(q["status"] == q["depth_status"] == "retained" for q in frozen))
        self.assertEqual(json.loads(self.path.read_bytes()), self.snapshot)
        recovered = self.now + timedelta(seconds=7320)
        fresh = self.save(recovered, price_usdt="0.03")
        self.assertEqual(self.publish(recovered)[-1], fresh)
        self.assertEqual(self.publish(recovered + timedelta(seconds=60))[-1], fresh)
        self.assertEqual(self.publish(recovered + timedelta(seconds=200))[-1],
                         {**fresh, "status": "retained", "depth_status": "retained"})

    def test_new_aster_receipts_while_other_collector_stopped(self):
        for seconds in (0, 120, 240):
            instant = self.now + timedelta(seconds=seconds)
            fresh = self.save(instant)
            public = self.publish(instant)
            self.assertEqual(public[-1], fresh)
            for q, initial in zip(public[:2], self.snapshot["quotes"]):
                self.assertEqual(q["source_at"], initial["source_at"])
                self.assertEqual(q["depth_received_at"], initial["depth_received_at"])
                if seconds:
                    self.assertEqual(q["status"], "retained")
                    self.assertEqual(q["depth_status"], "retained")

    def test_independent_quote_and_depth_floor_after_relay_is_lost(self):
        latest = self.publish(self.now)[-1]
        self.receipt.unlink()
        instant = self.now + timedelta(seconds=40)
        new = self.quote("Aster", instant)
        old = self.snapshot["quotes"][-1]
        new.update({k: old[k] for k in market.DEPTH_FIELDS})
        self.snapshot["quotes"][-1] = new
        self.path.write_text(json.dumps(self.snapshot))
        published = self.publish(instant)[-1]
        self.assertEqual(published["status"], "ok")
        self.assertEqual(published["source_at"], new["source_at"])
        self.assertEqual(published["depth_status"], "retained")
        self.assertEqual(published["depth_source_at"], latest["depth_source_at"])
        old.update({k: self.quote("Aster", instant)[k] for k in market.DEPTH_FIELDS})
        self.snapshot["quotes"][-1] = old
        self.path.write_text(json.dumps(self.snapshot))
        published = self.publish(instant)[-1]
        self.assertEqual(published["status"], "retained")
        self.assertEqual(published["source_at"], new["source_at"])
        self.assertEqual(published["depth_status"], "ok")
        self.assertEqual(published["depth_source_at"], stamp(instant))

    def test_missing_collector_can_use_relay_and_last_local_publication(self):
        self.path.unlink()
        result = self.publish(self.now)
        self.assertEqual([q["status"] for q in result], ["unavailable", "unavailable", "ok"])
        self.assertEqual(self.publish(self.now + timedelta(seconds=60)), result)
        self.receipt.write_text("{")
        again = self.publish(self.now + timedelta(seconds=90))
        self.assertEqual(again[-1], {**result[-1], "status": "retained", "depth_status": "retained"})
        self.assertEqual(again[:2], result[:2])

    def test_corrupt_publication_cannot_block_fresh_data(self):
        self.publish(self.now)
        path = self.root / 'site/data/latest.json'
        for text in ('{', '[]', '{"exchange_quotes":{}}', 'x' * (market.MAX_PUBLICATION_BYTES+1)):
            path.write_text(text)
            self.assertEqual(self.publish(self.now)[-1]["source_at"], stamp(self.now))

    def test_depth_validation_even_with_no_ticker(self):
        row = self.snapshot["quotes"][0]
        row.update(status="unavailable", source_at=None, received_at=None, price_usdt=None)
        market.validate_public_snapshot(self.snapshot, now=self.now)
        for key, value in (("depth_received_at", stamp(self.now + timedelta(minutes=3))),
                           ("depth_status", "unchecked"), ("buy_depth_mars", "-1"),
                           ("depth_group", "other")):
            bad = {**self.snapshot, "quotes": [{**row, key: value}, *self.snapshot["quotes"][1:]]}
            with self.subTest(key=key), self.assertRaises(ValueError):
                market.validate_public_snapshot(bad, now=self.now)

    def test_pending_book_only_and_retention_at_collection(self):
        from unittest.mock import patch
        valid = self.quote("KTX", self.now)
        book_only = market._unavailable("KTX")
        book_only.update({k: valid[k] for k in market.DEPTH_FIELDS})
        result = {"checked_at": stamp(self.now), "quotes": [book_only,
                  self.quote("LBank", self.now), self.quote("Aster", self.now)]}
        with patch.object(market, "collect_quotes", return_value=result):
            updated = market.update_quotes(self.root)["quotes"][0]
        self.assertEqual(updated["status"], "retained")
        self.assertEqual(updated["depth_status"], "ok")
        self.assertEqual(updated["depth_source_at"], valid["depth_source_at"])
        self.assertEqual(updated["source_at"], stamp(self.checked))

    def test_clock_skew_cannot_accumulate(self):
        for prefix in ("", "depth_"):
            row = self.snapshot["quotes"][-1]
            updated = {**row, prefix + "received_at": stamp(self.now + timedelta(seconds=50)),
                       prefix + "source_at": stamp(self.now + timedelta(seconds=105))}
            snapshot = {"schema": 1, "checked_at": stamp(self.now), "quotes": [*self.snapshot["quotes"][:2], updated]}
            with self.subTest(prefix=prefix), self.assertRaises(ValueError):
                market.validate_public_snapshot(snapshot, now=self.now)
