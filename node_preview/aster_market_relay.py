"""Request the Aster spot quote from GitHub and cache the verified receipt."""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import tempfile
import time
from pathlib import Path

from node_preview.bootstrap import atomic_json
from node_preview.exchange_quotes import ASTER_GITHUB_FILE, MAX_SNAPSHOT_BYTES, validate_aster_github_receipt
from node_preview.github_backup import BackupError, Config, GitTransport, _sha


REPOSITORY = "zhouyunqi250-create/marschain-power-site"
REQUEST_BRANCH = "aster-market-request"
DATA_BRANCH = "aster-market-data"
INTERVAL = 120


def request_market(transport: GitTransport, slot: int) -> str:
    previous = transport._head()
    message = f"Aster market slot {slot}\n".encode()
    if previous and transport._git(["show", "-s", "--format=%B", previous]).strip() == message.strip():
        return previous
    transport._git(["fetch", "--no-tags", "--depth=1", "origin", "refs/heads/main"])
    main = _sha(transport._git(["rev-parse", "FETCH_HEAD"]).decode().strip())
    tree = _sha(transport._git(["rev-parse", f"{main}^{{tree}}"]).decode().strip())
    identity = dict(transport.env, GIT_AUTHOR_NAME="MarsChain market relay",
                    GIT_AUTHOR_EMAIL="markets@marschainrank.com", GIT_COMMITTER_NAME="MarsChain market relay",
                    GIT_COMMITTER_EMAIL="markets@marschainrank.com")
    ref = f"refs/heads/{REQUEST_BRANCH}"
    commit = _sha(transport._git(["commit-tree", tree, "-p", main], message, env=identity).decode().strip())
    transport._git(["push", "--porcelain", f"--force-with-lease={ref}:{previous or ''}", "origin", f"{commit}:{ref}"])
    return commit


def read_receipt(transport: GitTransport, slot: int, commit: str) -> dict | None:
    head = transport._head()
    if head is None:
        return None
    raw = transport._git(["show", f"{head}:aster-market.json"])
    if len(raw) > MAX_SNAPSHOT_BYTES:
        raise ValueError("Aster GitHub receipt is too large")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("Invalid Aster GitHub receipt")
    if data.get("slot") != slot or data.get("request_commit") != commit:
        return None
    return validate_aster_github_receipt(data)


def collect(root: Path) -> dict:
    config = Config.environment()
    if config.repository != REPOSITORY or config.transport != "git":
        raise BackupError("Aster relay requires the existing leaderboard Git transport")
    state = root / "state"
    private = state / "aster-market-relay"
    private.mkdir(mode=0o700, parents=True, exist_ok=True)
    # Serialize this relay only. The kernel releases this lock on timeout or exit.
    with (private / "relay.flock").open("a") as guard:
        fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix="aster-", dir=os.environ.get("RUNTIME_DIRECTORY") or None) as tmp:
            return _collect_slot(state, private, Path(tmp))


def _request_transport(private: Path, scratch: Path) -> GitTransport:
    """Avoid a locked repository before GitTransport writes its local config."""
    config = Config(REPOSITORY, branch=REQUEST_BRANCH, prefix="request")
    for base in (private, private / "reserve"):
        repo = base / f"{config.identity()}.git"
        if base.is_symlink() or repo.is_symlink():
            raise BackupError("Aster request cache must not be a symlink")
        # Do not remove any Git locks, even if they look old. A background Git
        # task could still own them. Reuse a separate request cache instead.
        if (any((repo / name).exists() for name in
                ("shallow.lock", "config.lock", "FETCH_HEAD.lock", "packed-refs.lock"))
                or any((repo / "refs").rglob("*.lock"))):
            print(json.dumps({"state": "bypassing_locked_request_cache",
                              "cache": "primary" if base == private else "reserve"}), flush=True)
            continue
        base.mkdir(mode=0o700, exist_ok=True)
        return GitTransport(config, base)
    return GitTransport(config, scratch)


def _collect_slot(state: Path, private: Path, scratch: Path) -> dict:
    now = int(time.time())
    slot = now // INTERVAL * INTERVAL
    if now - slot > 60:
        raise BackupError("Aster request started too late for this two-minute slot")
    request = _request_transport(private, scratch)
    # The data branch is one small, parentless receipt. Reuse the reader within
    # this slot only, so a killed fetch cannot block a subsequent two-minute slot.
    reader = GitTransport(Config(REPOSITORY, branch=DATA_BRANCH, prefix="receipt"), scratch)
    commit = request_market(request, slot)
    print(json.dumps({"state": "requested", "slot": slot, "request_commit": commit}), flush=True)
    deadline = slot + INTERVAL - 5
    while time.time() < deadline:
        data = read_receipt(reader, slot, commit)
        if data is not None:
            if time.time() >= deadline:
                break
            atomic_json(state / ASTER_GITHUB_FILE, data)
            return {"state": "received", "slot": slot, "request_commit": commit,
                    "quote_at": data["quote"]["source_at"], "depth_at": data["quote"]["depth_source_at"],
                    "checked_at": data["checked_at"], "latency_seconds": int(time.time()) - now}
        time.sleep(min(5, max(0, deadline - time.time())))
    raise BackupError("No matching Aster GitHub receipt before the next request")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    args = parser.parse_args()
    result = collect(args.root.expanduser().resolve())
    print(json.dumps(result), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
