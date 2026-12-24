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
        self.save(self.now, source_at=stamp(self.now - timedelta(seconds=130)))
        self.assertEqual(market.load_publication_snapshot(self.root), self.snapshot)

    def test_incomplete_receipt_preserves_previous_snapshot(self):
        for bad in ('{', '{}', 'x' * (market.MAX_SNAPSHOT_BYTES + 1)):
            self.receipt.write_text(bad)
            self.assertEqual(market.load_publication_snapshot(self.root), self.snapshot)
        self.receipt.unlink()
        self.assertEqual(market.load_publication_snapshot(self.root), self.snapshot)
