"""Rebuild the last due Beijing 08:00 ranking in an isolated temporary directory.

Read public files from GitHub, authenticate them against local upload receipts,
then import the private local power archive. Never query the live databases.
"""
from __future__ import annotations

import argparse
import fcntl
import gzip
import hashlib
import json
import re
import shutil
import sqlite3
import tempfile
import time
from contextlib import closing, nullcontext
from pathlib import Path

from node_preview import daily_metrics
from node_preview.bootstrap import atomic_json
from node_preview.chain import address
from node_preview.freeze import DAY, archive_name, sha256
from node_preview.github_backup import (
    BackupError, Config, GitTransport, Snapshot, _receipt_matches, _sha, read_snapshot,
)

PROOFS = (daily_metrics.ADDRESS, daily_metrics.HOLDERS)
LIMITS = {"manifest.json": 128 * 1024, "public.json": 2 * 1024 * 1024,
          **{name: 4096 for name in PROOFS}}


def _fetch(config: Config, dest: Path) -> None:
    # Use a new bare repository. Never check out paths supplied by the remote.
    client = GitTransport(config, dest.parent)
    head = _sha(client._head())
    paths = {f"{config.prefix}/{dest.name}/{name}": name for name in LIMITS}
    listing = client._git(["ls-tree", "-l", "-z", head, "--", *paths])
    for entry in listing.split(b"\0"):
        if not entry:
            continue
        info, path = entry.split(b"\t", 1)
        mode, kind, oid, size = info.split()
        name = paths[path.decode()]
        if mode != b"100644" or kind != b"blob" or not 0 < int(size) <= LIMITS[name]:
            raise BackupError("invalid_remote_file")
        raw = client._git(["cat-file", "blob", _sha(oid.decode())])
        if len(raw) != int(size):
            raise BackupError("truncated_remote_file")
        (dest / name).write_bytes(raw)


def _verify_receipts(state: Path, config: Config, dest: Path, base: Snapshot, now: int) -> int:
    folder = state / "daily-metrics"
    required = set()
    anchor = folder / "start.json"
    if anchor.exists():
        # Mirror daily_metrics.jobs without initializing or modifying its anchor.
        start = json.loads(anchor.read_bytes())["started_at"]
        if type(start) is not int or not 0 < start <= now:
            raise BackupError("invalid_metric_start")
        if start < base.target + DAY:
            required.add(daily_metrics.ADDRESS)
        if start < base.target + daily_metrics.CAPTURE_WINDOW:
            required.add(daily_metrics.HOLDERS)

    private = state / "github-backup"
    receipts = private / config.identity()
    lock = private / "backup.lock"
    # Only synchronize receipt reads. Network and import work never hold this lock.
    with (lock.open("rb") if lock.exists() else nullcontext()) as handle:
        if handle:
            fcntl.flock(handle, fcntl.LOCK_SH)
        receipt = receipts / f"{base.name}.json"
        if receipt.is_symlink() or not _receipt_matches(receipt, base.inventory()):
            raise BackupError("unverified_main_archive")
        for name in PROOFS:
            receipt = receipts / f"{base.name}.{name}"
            file = dest / name
            if receipt.exists() or file.exists() or (folder / base.name / name).exists():
                required.add(name)
            if name in required:
                raw = file.read_bytes()
                proof = Snapshot(base.name, base.target, base.source_block, base.source_hash, {name: raw})
                if receipt.is_symlink() or not _receipt_matches(receipt, proof.inventory()):
                    raise BackupError("unverified_summary")
                daily_metrics.validate(name, json.loads(raw), base.target, base)
    return len(required)


FIELDS = {"address", "power", "burned", "total_burned", "upline1", "upline2", "fetched_block"}


def _record(pairs: list) -> dict:
    row = dict(pairs)
    if len(pairs) != len(FIELDS) or row.keys() != FIELDS:
        raise BackupError("invalid_power_fields")
    return row


def _records(path: Path, base: Snapshot, expected: int):
    with gzip.open(path, "rb") as stream:
        for count, line in enumerate(stream, 1):
            row = json.loads(line, object_pairs_hook=_record)
            account = row["address"]
            if (count > expected or not account or address(account, allow_zero=True) != account
                    or type(row["fetched_block"]) is not int or row["fetched_block"] != base.source_block
                    or any(address(row[k]) != row[k] for k in ("upline1", "upline2"))
                    or any(not re.fullmatch(r"0|[1-9][0-9]{0,77}", row[k])
                           for k in ("power", "burned", "total_burned"))):
                raise BackupError("invalid_power_record")
            yield row


def _restore(source: Path, dest: Path, base: Snapshot) -> dict:
    manifest = json.loads(base.files["manifest.json"])
    info = manifest["files"]["power.jsonl.gz"]
    if (source.parent.is_symlink() or source.is_symlink() or not source.is_file()
            or source.stat().st_size != info["bytes"]):
        raise BackupError("invalid_private_archive")
    copy = dest / source.name
    shutil.copyfile(source, copy)
    if copy.stat().st_size != info["bytes"] or sha256(copy) != info["sha256"]:
        raise BackupError("private_checksum_mismatch")

    database = dest / "restored.sqlite3"
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("""CREATE TABLE powers(address TEXT PRIMARY KEY, power TEXT NOT NULL,
                      burned TEXT, total_burned TEXT, upline1 TEXT, upline2 TEXT,
                      fetched_block INTEGER NOT NULL) WITHOUT ROWID""")
        db.executemany("""INSERT INTO powers VALUES
                        (:address,:power,:burned,:total_burned,:upline1,:upline2,:fetched_block)""",
                       _records(copy, base, manifest["known_count"]))

    # Reopen the committed database. SQLite integer sums can overflow for contract values.
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise BackupError("invalid_restored_database")
        digest = hashlib.sha256()
        count = positive = total = 0
        for account, power in db.execute("SELECT address,power FROM powers ORDER BY address"):
            digest.update((account + "\n").encode())
            count += 1
            positive += power != "0"
            total += int(power)
        rows = db.execute("""SELECT address,power FROM powers WHERE power!='0'
                           ORDER BY length(power) DESC,power DESC,address LIMIT 100""").fetchall()
    expected = [{"rank": i, "address": a, "power": p} for i, (a, p) in enumerate(rows, 1)]
    public = json.loads(base.files["public.json"])
    meta = public["meta"]
    if (count != manifest["known_count"] or positive != manifest["positive_power_count"]
            or str(total) != manifest["discovered_total_power"]
            or digest.hexdigest() != manifest["address_set_sha256"]
            or meta["node_preview"]["known_addresses"] != count or meta["positive_power_count"] != positive
            or str(meta["discovered_total_power"]) != str(total)
            or str(meta["network_total_power"]) != manifest["network_total_power"]
            or expected != public["rows"]):
        raise BackupError("restored_ranking_mismatch")
    return {"known_count": count, "positive_power_count": positive,
            "discovered_total_power": str(total), "public_rows": len(rows)}


def run(root: Path, *, now: int | None = None) -> dict:
    root = Path(root).expanduser().resolve()
    state = root / "state"
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (state / "restore-drill.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {"state": "busy"}
        start = time.monotonic()
        now = int(time.time()) if now is None else now
        target = (now - daily_metrics.GRACE) // DAY * DAY
        name = archive_name(target)
        status = {"started_at": now, "target_timestamp": target, "archive": name}
        report = state / "restore-drill-status.json"
        atomic_json(report, dict(status, state="running"))
        stage = "fetch"
        try:
            config = Config.environment("git")
            with tempfile.TemporaryDirectory(prefix="rank-restore-") as temporary:
                dest = Path(temporary) / name
                dest.mkdir()
                _fetch(config, dest)
                stage = "snapshot"
                base = read_snapshot(dest)
                stage = "receipts_and_proofs"
                proofs = _verify_receipts(state, config, dest, base, now)
                stage = "private_restore"
                totals = _restore(root / "archives" / name / "power.jsonl.gz", dest, base)
                stage = "cleanup"
            status.update(state="complete", proofs=proofs, **totals)
        except Exception:
            # Archive contents and SSH errors can contain private data.
            status.update(state="error", stage=stage, failed_at=int(time.time()))
        status.update(checked_at=int(time.time()), elapsed_seconds=round(time.monotonic() - start, 3))
        atomic_json(report, status)
        return status


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        result = run(args.root)
    except Exception:
        result = {"state": "error", "stage": "state_io"}
    print(json.dumps(result), flush=True)
    return int(result["state"] != "complete")


if __name__ == "__main__":
    raise SystemExit(main())
