"""Freeze two aggregate-only proofs before upload and append to verified 08:00 archives."""
from __future__ import annotations

import argparse
import contextlib
import fcntl
import json
import re
import sqlite3
import time
from decimal import Decimal, localcontext
from pathlib import Path

from node_preview.bootstrap import atomic_json
from node_preview.chain import RPC, quantity
from node_preview.freeze import DAY, archive_name, cutoff_block
from node_preview.github_backup import (
    BackupError, Config, GitTransport, RestTransport, Snapshot, _public_boundary,
    _receipt_matches, read_snapshot,
)
from node_preview.holder_ranking import validate_public_snapshot
from node_preview.holder_ranking_snapshot import collect_snapshot
from node_preview.metrics import EXPLORER_API

ADDRESS = "address-sample.json"
HOLDERS = "holder-summary.json"
CAPTURE_WINDOW = 600
GRACE = 1800


def address_sample(root: Path, target: int) -> dict:
    db = root / "state/preview.sqlite3"
    with contextlib.closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=4)) as conn:
        row = conn.execute("SELECT received_at,payload,provenance FROM preview_metric_cutoff_samples "
                           "WHERE kind='official_stats' AND cutoff=?", (target,)).fetchone()
    if not row:
        raise BackupError("missing_address_sample")
    stamp, data, proof = row[0], json.loads(row[1]), json.loads(row[2])
    if (proof.get("source") != EXPLORER_API + "/stats" or proof.get("exact_cutoff") is not False
            or proof.get("timing_status") != "sampled_near_cutoff"
            or proof.get("received_at") != stamp or proof.get("cutoff_timestamp") != target
            or proof.get("offset_seconds") != stamp - target):
        raise BackupError("invalid_address_provenance")
    return {"schema": 1, "target_timestamp": target, "source": EXPLORER_API + "/stats",
            "received_at": stamp, "offset_seconds": stamp - target, "exact_cutoff": False,
            "total_wallets": data["total_wallets"]}


def share(top: int, total: int) -> str:
    with localcontext() as ctx:
        ctx.prec = 100
        return format(Decimal(top) * 100 / total, ".8f")


def holder_summary(root: Path, target: int) -> dict:
    # Capture independently of GitHub latency, even before the main freeze starts.
    block, _ = cutoff_block(RPC(timeout=3), target)
    pin = (quantity(block["number"]), block["hash"].lower(), quantity(block["timestamp"]))
    sources = [Path.home() / "marschain-node/full-power-export/scan.sqlite3", root / "state/preview.sqlite3"]
    result = collect_snapshot(sources, pinned_block=pin, max_seconds=60)
    counts = result["receipt"]["sources"]
    if (len(counts) != 2 or any(c["invalid_rows"] or not c["address_count"] for c in counts)
            or result["receipt"]["system_balance_query_count"] != 0):
        raise BackupError("invalid_holder_sources")
    public = validate_public_snapshot(result["public"])
    meta, rows = public["meta"], public["rows"]
    top = sum(int(row["balance_wei"]) for row in rows)
    total = int(meta["share_denominator_wei"])
    return {"schema": 1, "target_timestamp": target, "block_number": meta["block_number"],
            "block_hash": meta["block_hash"], "block_timestamp": meta["block_timestamp"],
            "collected_at": meta["created_at"], "row_count": len(rows), "excluded_systems": True,
            "scope": meta["share_denominator_scope"], "indexed_count": meta["ranking_address_count"],
            "top100_total_wei": str(top), "share_denominator_wei": str(total),
            "top100_share_percent": share(top, total)}


def validate(name: str, data: dict, target: int, base: Snapshot | None = None) -> None:
    """Only a closed schema of validated scalar values may cross the public boundary."""
    _public_boundary(data)
    if (type(data) is not dict or type(data.get("schema")) is not int or data["schema"] != 1
            or type(data.get("target_timestamp")) is not int or data["target_timestamp"] != target
            or target % DAY or (base and base.target != target)):
        raise BackupError("invalid_summary_cutoff")
    common = {"schema", "target_timestamp"}
    if name == ADDRESS:
        if (set(data) != common | {"source", "received_at", "offset_seconds", "exact_cutoff", "total_wallets"}
                or data["source"] != EXPLORER_API + "/stats" or data["exact_cutoff"] is not False
                or any(type(data[key]) is not int for key in ("total_wallets", "received_at", "offset_seconds"))
                or data["total_wallets"] <= 0 or abs(data["offset_seconds"]) > 90
                or data["received_at"] - target != data["offset_seconds"]):
            raise BackupError("invalid_address_sample")
        return
    ints = {"row_count", "indexed_count", "block_number", "block_timestamp", "collected_at"}
    if (name != HOLDERS or set(data) != common | ints | {"scope", "block_hash", "excluded_systems",
            "top100_total_wei", "share_denominator_wei", "top100_share_percent"}
            or any(type(data[key]) is not int for key in ints)
            or data["excluded_systems"] is not True or data["scope"] != "indexed_non_system_addresses"
            or data["row_count"] != 100 or data["indexed_count"] < 100 or data["block_number"] < 1
            or not re.fullmatch(r"0x[0-9a-f]{64}", data["block_hash"])
            or not 0 < data["block_timestamp"] < target <= data["collected_at"] <= target + CAPTURE_WINDOW
            or any(not re.fullmatch(r"[1-9][0-9]{0,90}", data[k])
                   for k in ("top100_total_wei", "share_denominator_wei"))):
        raise BackupError("invalid_holder_summary")
    top, total = int(data["top100_total_wei"]), int(data["share_denominator_wei"])
    if top > total or data["top100_share_percent"] != share(top, total):
        raise BackupError("invalid_holder_share")
    if base and (base.source_block != data["block_number"] or base.source_hash != data["block_hash"]
                 or json.loads(base.files["manifest.json"])["source_block_timestamp"] != data["block_timestamp"]):
        raise BackupError("holder_cutoff_block_mismatch")


def jobs(folder: Path, now: int):
    """Persist first due dates. Never substitute current holdings for a missed cutoff."""
    today = now // DAY * DAY
    anchor = folder / "start.json"
    if not anchor.exists():
        atomic_json(anchor, {"started_at": now})
    start = json.loads(anchor.read_bytes())["started_at"]
    if type(start) is not int or not 0 < start <= now:
        raise BackupError("invalid_metric_start")
    first = start // DAY * DAY
    for target in range(today, first - 1, -DAY):
        if target > first or start - first < CAPTURE_WINDOW:
            yield target, HOLDERS
        yield target, ADDRESS


def run(root: Path, *, publish: bool, now: int | None = None) -> dict:
    root = Path(root).resolve()
    now = int(time.time()) if now is None else now
    state = root / "state"
    private, folder = state / "github-backup", state / "daily-metrics"
    for path in (private, folder):
        path.mkdir(mode=0o700, exist_ok=True, parents=True)
    config = Config.environment() if publish else None
    client = None
    phase = "publish" if publish else "capture"
    done, pending, failures = [], [], []
    skipped = attempts = 0
    gaps = []
    base = None
    lock_path = private / "backup.lock" if publish else folder / "capture.lock"
    with lock_path.open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {"state": "busy", "phase": phase, "private_exports_uploaded": False}
        if publish and not (folder / "start.json").exists():
            raise BackupError("daily_capture_not_initialized")
        for target, name in jobs(folder, now):
            day = archive_name(target)
            key = f"{day}/{name}"
            path = folder / key
            try:
                if name == ADDRESS and now - target <= 90:
                    # Let the official sampler finish choosing its closest response.
                    pending.append(key)
                    continue
                if not path.exists() and not publish:
                    if name == HOLDERS and now - target >= CAPTURE_WINDOW:
                        raise BackupError("missed_holder_cutoff")
                    data = (holder_summary if name == HOLDERS else address_sample)(root, target)
                    validate(name, data, target)
                    atomic_json(path, data)
                    done.append(key)
                if not publish:
                    continue
                receipts = private / config.identity()
                if not path.exists() or not (receipts / f"{day}.json").exists():
                    if now - target >= GRACE:
                        raise BackupError("missing_proof_or_main_receipt")
                    pending.append(key)
                    continue
                if path.is_symlink() or path.stat().st_size > 4096:
                    raise BackupError("invalid_summary_file")
                raw = path.read_bytes()
                data = json.loads(raw)
                # Reject hidden duplicate keys, extra content and noncanonical files.
                if raw != (json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode():
                    raise BackupError("invalid_summary_bytes")
                receipt = receipts / f"{day}.{name}"
                # Avoid decoding every historical ranking on each 5-minute retry.
                if receipt.is_file():
                    prior = json.loads(receipt.read_bytes())
                    if 0 <= now - prior.get("last_verified_at", 0) < DAY:
                        inv = prior["inventory"]
                        cached = Snapshot(day, target, inv["source_block"], inv["source_block_hash"], {name: raw})
                        if _receipt_matches(receipt, cached.inventory()):
                            skipped += 1
                            continue
                if base is None or base.name != day:
                    base = read_snapshot(root / "archives" / day)
                if not _receipt_matches(receipts / f"{day}.json", base.inventory()):
                    raise BackupError("unverified_main_archive")
                validate(name, data, target, base)
                snap = Snapshot(day, target, base.source_block, base.source_hash, {name: raw})
                existing = _receipt_matches(receipt, snap.inventory())
                record = json.loads(receipt.read_bytes()) if existing else {}
                if attempts >= 6:
                    pending.append(key)
                    continue
                attempts += 1
                if client is None:
                    client = (GitTransport if config.transport == "git" else RestTransport)(config, private)
                if existing:
                    record.update(client.verify(snap))
                else:
                    record = {**client.publish(snap), "inventory": snap.inventory(),
                              "repository": config.repository, "branch": config.branch,
                              "uploaded_at": int(time.time()), "private_exports_uploaded": False}
                if record.get("verified") is not True:
                    raise BackupError("unverified_summary")
                record["last_verified_at"] = int(time.time())
                atomic_json(receipt, record)
                done.append(key)
            except Exception as exc:
                error = str(exc) if isinstance(exc, BackupError) else type(exc).__name__
                if isinstance(exc, RuntimeError) and str(exc) == "historical state unavailable":
                    error = "historical_state_unavailable"
                log = gaps if target < now // DAY * DAY and not path.exists() else failures
                log.append({"file": key, "error": error})
        status = {"state": "error" if failures else "pending" if pending else "complete",
                  "phase": phase, "checked_at": now, "completed": done, "already_verified": skipped,
                  "pending": pending, "failures": failures, "historical_gaps": gaps, "private_exports_uploaded": False}
        atomic_json(state / f"daily-metrics-{phase}-status.json", status)
        return status


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--capture", action="store_true")
    mode.add_argument("--publish", action="store_true")
    args = parser.parse_args()
    status = run(args.root, publish=args.publish)
    print(json.dumps(status))
    return int(status["state"] == "error")


if __name__ == "__main__":
    raise SystemExit(main())
