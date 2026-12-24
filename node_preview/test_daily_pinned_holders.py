"""Offline checks for a daily holder census pinned to the power cutoff block."""
from __future__ import annotations

import unittest
from unittest.mock import patch

from node_preview import holder_ranking_snapshot as snapshot
from node_preview.test_holder_ranking_snapshot import FakeRpc, address


class DailyPinnedHolderTests(unittest.TestCase):
    def setUp(self):
        self.wallets = {address(i): hex(i) for i in range(1, 111)}
        self.rpc = FakeRpc({**self.wallets, snapshot.POWER: hex(10**30)})
        self.rpc.head = hex(150)
        self.pin = (100, self.rpc.hash, 1_700_000_000)

    def collect(self, pin):
        addresses = {*self.wallets, snapshot.ZERO, snapshot.DEAD, snapshot.POWER}
        with patch.object(snapshot, "read_addresses", return_value=(addresses, [])):
            return snapshot.collect_snapshot([], rpc=self.rpc, pinned_block=pin,
                                             workers=2, batch_size=17, wall_clock=lambda: 1_700_000_180)

    def test_all_batches_header_and_code_use_cutoff_instead_of_current_safe_head(self):
        result = self.collect(self.pin)
        for part in ("public", "private", "receipt"):
            meta = result[part]["meta"]
            self.assertEqual((meta["block_number"], meta["block_hash"], meta["block_timestamp"]), self.pin)
        self.assertEqual(len(result["public"]["rows"]), 100)
        self.assertEqual(result["public"]["meta"]["share_denominator_wei"], str(sum(range(1, 111))))
        self.assertEqual(self.rpc.header_count, 2)
        for method, params in self.rpc.calls:
            if method == "eth_getBlockByNumber":
                self.assertEqual(params, [hex(100), False])
            elif method in ("eth_getBalance", "eth_getCode"):
                self.assertEqual(params[1], hex(100))
                self.assertNotEqual(params[0], snapshot.POWER)
        self.assertEqual({params[0] for method, params in self.rpc.calls if method == "eth_getBalance"},
                         {*self.wallets, snapshot.ZERO, snapshot.DEAD})
        self.assertEqual({params[0] for method, params in self.rpc.calls if method == "eth_getCode"},
                         {address(i) for i in range(11, 111)})

    def test_confirmation_boundary(self):
        self.rpc.head = hex(105)
        with self.assertRaises((ValueError, RuntimeError)):
            self.collect(self.pin)
        self.assertFalse(any(method == "eth_getBalance" for method, _ in self.rpc.calls))
        self.rpc.head = hex(106)
        self.assertEqual(self.collect(self.pin)["public"]["meta"]["block_number"], 100)

    def test_conflicting_or_incomplete_pin_rejected_before_census(self):
        number, block_hash, stamp = self.pin
        for pin in ((number, "0x" + "cd" * 32, stamp), (number, block_hash, stamp + 1),
                    (), (number,), (number, block_hash), (None, block_hash, stamp),
                    (number, None, stamp), (number, block_hash, None)):
            with self.subTest(pin=pin):
                self.rpc.calls.clear()
                with self.assertRaises((ValueError, RuntimeError)):
                    self.collect(pin)
                self.assertFalse(any(method == "eth_getBalance" for method, _ in self.rpc.calls))

    def test_reorg_during_pinned_census_is_rejected(self):
        self.rpc.final_hash = "0x" + "cd" * 32
        with self.assertRaises((ValueError, RuntimeError)):
            self.collect(self.pin)
        self.assertEqual(self.rpc.header_count, 2)
        self.assertTrue(any(method == "eth_getBalance" for method, _ in self.rpc.calls))

    def test_pruned_state_reports_only_sanitized_reason(self):
        batch = [{"jsonrpc": "2.0", "id": 0, "result": "0x1"},
                 {"jsonrpc": "2.0", "id": 1,
                  "error": {"code": -32000, "message": "missing trie node PRIVATE_RPC_DETAILS"}}]
        with self.assertRaises(RuntimeError) as error:
            snapshot.decode_rpc_batch(batch, 2)
        reason = str(error.exception).lower()
        self.assertIn("historical state unavailable", reason)
        self.assertNotIn("missing trie node", reason)
        self.assertNotIn("private_rpc_details", reason)


if __name__ == "__main__":
    unittest.main()
