"""Produce small public preview snapshots independently of chain collection."""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import sqlite3
import time
from pathlib import Path

from marschain_power_rank import format_beijing_datetime
from node_preview.bootstrap import atomic_json
from node_preview.chain import RPC
from node_preview.collector import read_status
from node_preview.exchange_quotes import load_publication_snapshot as load_exchange_quotes
from node_preview.frontend import build_preview, public_payload
from node_preview.metrics import MetricStore
from node_preview.share_report import build_share_report
from node_preview.holder_ranking import load_public_snapshot, validate_public_snapshot


class SnapshotPending(RuntimeError):
    pass


def ranking(db: sqlite3.Connection) -> tuple[list[dict], dict]:
    values = db.execute("SELECT address,power,burned,total_burned,upline1,upline2,fetched_block,fetched_at FROM preview_power_state").fetchall()
    positive = [row for row in values if int(row[1]) > 0]
    positive.sort(key=lambda row: (-int(row[1]), row[0]))
    rows = [{"rank": rank, "address": row[0], "power": str(int(row[1])),
             "burned_amount": row[2], "total_burned_amount": row[3],
             "upline1": row[4], "upline2": row[5]}
            for rank, row in enumerate(positive[:100], 1)]
    return rows, {"positive_power_count": len(positive), "full_ranked_count": len(positive),
                  "discovered_total_power": sum(int(row[1]) for row in values),
                  "oldest_checked_block": min((row[6] for row in values), default=None),
                  "last_checked_block": max((row[6] for row in values), default=None)}


def compose(root: Path, seeds: dict, metrics: MetricStore, *, production: bool = False) -> tuple[dict, dict]:
    start = time.monotonic()
    database = root / "state/preview.sqlite3"
    with sqlite3.connect(f"file:{database}?mode=ro", uri=True, timeout=15) as db:
        db.execute("BEGIN")
        status = read_status(db)
        known = db.execute("SELECT COUNT(*) FROM addresses").fetchone()[0]
        source_block = int(status.get("checkpoint_block") or 0)
        collection_start = int(status.get("collection_start_block") or source_block)
        event_count = db.execute("SELECT COUNT(*) FROM preview_power_events WHERE block_number BETWEEN ? AND ?",
                                 (collection_start, source_block)).fetchone()[0]
        warmed = bool(status.get("calibration_done"))
        if status.get("state") in {"error", "needs_reconcile"}:
            raise RuntimeError(status.get("last_error") or status["state"])
        if warmed and (source_block < int(status.get("safe_head") or 0)
                       or source_block < int(status.get("power_state_block") or 0)
                       or source_block < int(status.get("global_power_block") or 0)):
            raise SnapshotPending(f"Collector has not completed discovery through its power read block ({source_block}); preserving last good preview")
        if warmed:
            rows, counts = ranking(db)
        else:
            rows = copy.deepcopy(seeds["payload"]["rows"][:100])
            counts = {}
    meta = copy.deepcopy(seeds["payload"]["meta"])
    # Current global values and daily facts keep their own provenance and clocks.
    if source_block:
        reader = RPC(metrics.rpc_url, timeout=10)
        if reader.block(source_block)["hash"].lower() != str(status.get("checkpoint_hash", "")).lower():
            raise RuntimeError("Snapshot checkpoint is no longer canonical")
        meta = metrics.refresh(meta, {"number": source_block, "hash": status.get("checkpoint_hash"),
                                      "timestamp": status.get("checkpoint_timestamp")},
                               observed_counts={"candidate_count": known,
                                                "positive_power_count": counts.get("positive_power_count")} if warmed else None)
        if reader.block(source_block)["hash"].lower() != str(status.get("checkpoint_hash", "")).lower():
            raise RuntimeError("Snapshot checkpoint changed while preparing metrics")
        if warmed and any(meta.get("preview_metric_sources", {}).get(key, {}).get("status") != "ok"
                          for key in ("network_total_power", "network_total_burned_tokens")):
            raise SnapshotPending("Node global values could not be verified at the snapshot block")
    now = int(time.time())
    if warmed:
        last_success = int(status.get("last_success") or 0)
        block_time = int(status.get("checkpoint_timestamp") or 0)
        if not last_success or now - last_success > 180 or not block_time or now - block_time > 240:
            raise SnapshotPending("Chain collection is delayed; preserving the last successful block and data time")
    state = str(status.get("state") or "calibrating")
    # A reader can observe the final committed batch in the few milliseconds
    # before the collector writes its end-of-run label. Structural checks above
    # already establish that discovery and state reads cover the same tip.
    if warmed and state in {"ready", "running", "live", "collecting", "catching_up"}:
        state = "ready"
    source_error = status.get("last_error")
    preview = {"state": state, "mode": "node_production" if production else "local_preview", "source_block": source_block,
               "source_block_hash": status.get("checkpoint_hash"),
               "source_block_timestamp": status.get("checkpoint_timestamp"),
               "generated_at": now, "known_addresses": known,
               "calibration_done": warmed,
               "calibration_count": status.get("calibrated_addresses", status.get("calibration_count", 0)),
               "calibration_total": status.get("calibration_total", known),
               "source_error": source_error, "last_collection_success": status.get("last_success"),
               "scope": "已发现地址集合；尚未覆盖全部链上地址",
               "ranking_source": "local_node_contract" if warmed else "public_seed_until_calibration_complete",
               "seed_generated_at": seeds["payload"]["meta"].get("generated_at"),
               "production_writes": False}
    if warmed:
        meta.update(counts)
        meta.update({"candidate_count": known, "address_pool_count": known,
                     "ranking_type": "node_verified_discovered_addresses", "refresh_mode": "node_incremental",
                     "generated_at": now, "generated_at_local": format_beijing_datetime(now),
                     "latest_block": source_block})
        total = int(meta.get("network_total_power") or 0)
        if total <= 0 or counts["discovered_total_power"] != total:
            raise SnapshotPending("Address power sum differs from the verified contract total; preserving the last reconciled ranking")
        meta["discovered_power_coverage"] = counts["discovered_total_power"] / total if total else None
        meta["target_met"] = bool(total and meta["discovered_power_coverage"] >= float(meta.get("coverage_target") or .8))
        meta["rpc_logs_seen"] = event_count
        meta["rpc_log_blocks_scanned"] = max(0, source_block - collection_start)
        meta["rpc_log_start_block"] = collection_start
        meta["rpc_log_end_block"] = source_block
        meta["power_cache_refreshed"] = int(status.get("last_statistics", {}).get("users_updated") or 0)
        meta["power_cache_hits"] = 0
        meta["power_cache_stale_fallbacks"] = 0
    meta["ranked_count"] = len(rows)
    meta["public_rank_limit"] = 100
    meta["paid_download"] = {"enabled": False}
    meta.pop("paid_download_api_base", None)
    preview["version"] = hashlib.sha256(json.dumps({"rows": rows, "block": source_block,
        "state": state, "calibration": preview["calibration_count"], "metrics": meta,
        "time": now // 60}, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:20]
    meta["node_preview"] = preview
    payload = public_payload({"meta": meta, "rows": rows})
    holders = load_public_snapshot(root, max_age=None)
    if holders is None:
        # A broken/new collector file must not erase the last checked public
        # holding snapshot or stop the independently verified power publication.
        try:
            previous_document = json.loads((root / "site/data/latest.json").read_bytes())
            prior = previous_document.get("holders") if isinstance(previous_document, dict) else None
            holders = validate_public_snapshot(prior, max_age=None)
        except (OSError, ValueError, TypeError, KeyError, RecursionError, OverflowError):
            holders = None
    if holders is not None:
        payload["holders"] = holders
        holder_digest = hashlib.sha256(json.dumps(holders, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        preview["version"] = hashlib.sha256((preview["version"] + holder_digest).encode()).hexdigest()[:20]
        payload["meta"]["node_preview"]["version"] = preview["version"]
    report = {"state": state, "version": preview["version"], "source_block": source_block,
              "generated_at": now, "ranking_source": preview["ranking_source"], "known_addresses": known,
              "calibration_done": warmed, "last_collection_success": status.get("last_success"),
              "source_block_timestamp": status.get("checkpoint_timestamp"),
              "power_sum_verified": bool(warmed and counts.get("discovered_total_power") == int(meta.get("network_total_power") or 0)),
              "public_rows": len(payload["rows"]), "production_writes": False,
              "elapsed_seconds": round(time.monotonic() - start, 3),
              "bytes": len(json.dumps(payload, ensure_ascii=False).encode()),
              "daily": meta.get("preview_daily_status"), "error": source_error}
    return payload, report


def _next_minute_delay(now: float) -> float:
    # Start after the :12 exchange poll and the usual :40 Aster receipt plus
    # its ten-second market update. Never wait for a particular venue.
    delay = (54 - now) % 60
    # The first pass after a restart runs immediately. Avoid a second pass
    # right on its heels if the service was restarted near the boundary.
    return delay + 60 if delay < 5 else delay


def run(root: Path, rpc_url: str, origin: str, interval: int, loop: bool, rebuild: bool, *, production: bool = False,
        source_root: Path | None = None) -> None:
    if source_root is not None and (production or source_root.resolve() == root.resolve()):
        raise ValueError("A separate source root is allowed only for an isolated review preview")
    collection_root = source_root or root
    store = MetricStore(root / "state/preview.sqlite3", rpc_url=rpc_url, seed_dir=root / "state",
                        observation_database=collection_root / "state/preview.sqlite3",
                        enable_official_relay=production)
    burn_rpc = RPC(rpc_url, timeout=2) if production else None
    seeds = store.bootstrap(origin=origin)
    built = False
    while True:
        began = time.monotonic()
        try:
            payload, report = compose(collection_root, seeds, store, production=production)
            if production and (quotes := load_exchange_quotes(root)) is not None:
                payload["exchange_quotes"] = quotes
            # The public report carries only its selected, verified day window.
            # It commits atomically with the matching minute data in latest.json.
            payload["share_report"] = build_share_report(
                collection_root, payload, cache_root=root, address_samples=store.report_address_samples,
                burn_rpc=burn_rpc)
            report["share_report_state"] = payload["share_report"]["state"]
            report["burn_quote_available"] = "burn_quote" in payload["share_report"].get("live", {})
            report["bytes"] = len(json.dumps(payload, ensure_ascii=False).encode())
            site = root / "site"
            if not built and (rebuild or not (site / "index.html").exists()):
                build_preview(payload, site, production=production)
            built = True
            # Only this compact file changes on ordinary publication cycles.
            atomic_json(site / "data/latest.json", payload)
            atomic_json(root / "state/publisher-status.json", report)
            print(json.dumps(report, ensure_ascii=False), flush=True)
        except SnapshotPending as exc:
            pending = {"state": "waiting_for_collector", "detail": str(exc), "attempted_at": int(time.time()),
                       "production_writes": False, "last_good_snapshot_preserved": True}
            atomic_json(root / "state/publisher-status.json", pending)
            print(json.dumps(pending, ensure_ascii=False), flush=True)
        except Exception as exc:
            failure = {"state": "error", "error": str(exc), "attempted_at": int(time.time()),
                       "production_writes": False, "last_good_snapshot_preserved": True}
            atomic_json(root / "state/publisher-status.json", failure)
            print(json.dumps(failure, ensure_ascii=False), flush=True)
            if not loop:
                raise
        if not loop:
            return
        if production and interval == 60:
            time.sleep(_next_minute_delay(time.time()))
        else:
            time.sleep(max(1, interval - (time.monotonic() - began)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--rpc", default="http://127.0.0.1:18555")
    parser.add_argument("--origin", default="https://marschain-power-site-chu.oss-cn-hangzhou.aliyuncs.com")
    parser.add_argument("--interval", type=int, default=60)
    parser.add_argument("--loop", action="store_true")
    parser.add_argument("--rebuild", action="store_true")
    parser.add_argument("--production", action="store_true", help="Build the approved public node-powered site shell")
    parser.add_argument("--source-root", type=Path, help="Read an existing collector without modifying its database; metrics stay under --root")
    args = parser.parse_args()
    run(args.root.resolve(), args.rpc, args.origin, args.interval, args.loop, args.rebuild, production=args.production,
        source_root=args.source_root.resolve() if args.source_root else None)


if __name__ == "__main__":
    main()
