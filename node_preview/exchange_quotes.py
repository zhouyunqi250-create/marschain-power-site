"""Collect and retain independent public KTX, LBank and Aster spot snapshots."""

from __future__ import annotations

import argparse
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_FLOOR
import fcntl
from functools import partial
import http.client
from http.client import HTTPException
import json
from pathlib import Path
import re
import socket
import stat
import ssl
from time import monotonic
from urllib.request import HTTPRedirectHandler, HTTPSHandler, ProxyHandler, Request, build_opener, getproxies

from node_preview.bootstrap import atomic_json


MARKETS = {
    "KTX": ("ticker", ("api.ktx.com", "api.ktx.news", "api.ktx.exchange"),
            "/api/v1/ticker?market=spot&symbol=MARS_USDT"),
    "LBank": ("last_trade", ("api.lbank.info", "api.lbkex.com"),
              "/v2/ticker/24hr.do?symbol=marschain_usdt"),
    "Aster": ("ticker_24h", ("sapi.asterdex.com",),
              "/api/v1/ticker/24hr?symbol=MARSUSDT"),
}
DEPTH_MARKETS = {
    "KTX": (("api.ktx.com", "api.ktx.news", "api.ktx.exchange"),
            "/api/v1/order_book?market=spot&symbol=MARS_USDT&level=1000&price_scale=4"),
    "LBank": (("api.lbank.info", "api.lbkex.com"),
              "/v2/depth.do?symbol=marschain_usdt&size=200"),
    "Aster": (("sapi.asterdex.com",),
              "/api/v1/depth?symbol=MARSUSDT&limit=1000"),
}
RETRY_HOSTS = {"KTX": "api.ktx.exchange", "LBank": "api.lbkex.com", "Aster": "sapi.asterdex.com"}
REQUEST_TIMEOUT = 6
COLLECTION_TIMEOUT = 10
MAX_BODY_BYTES = 65536
MAX_SNAPSHOT_BYTES = 8192
MAX_PUBLICATION_BYTES = 4 * 1024 * 1024
RECEIPT_LATE_AFTER = timedelta(seconds=150)
SNAPSHOT_FILE = "exchange-quotes.json"
ASTER_GITHUB_FILE = "aster-github-market.json"
ASTER_GITHUB_MAX_AGE = timedelta(minutes=3)
STALE_AFTER = timedelta(minutes=3)
MAX_CLOCK_SKEW = timedelta(minutes=1)
DECIMAL_TEXT = re.compile(r"[0-9]{1,24}(?:\.[0-9]{1,24})?\Z")
MILLISECONDS = re.compile(r"[0-9]{13}\Z")
UTC_TIMESTAMP = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+00:00\Z", re.ASCII)
AMOUNT_FIELDS = ("price_usdt", "base_volume_24h", "quote_turnover_24h_usdt")
DEPTH_FIELDS = ("depth_status", "buy_depth_mars", "sell_depth_mars", "buy_depth_levels",
                "sell_depth_levels", "depth_group", "depth_source_at", "depth_received_at")
PUBLIC_QUOTE_FIELDS = frozenset({"exchange", "symbol", "status", "source_at", "received_at",
                                 "source_time_kind", *AMOUNT_FIELDS, *DEPTH_FIELDS})


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, host, *args, pinned_ipv4: str, **kwargs):
        super().__init__(host, *args, **kwargs)

        def connect_ipv4(address, timeout=socket._GLOBAL_DEFAULT_TIMEOUT,
                         source_address=None, **_options):
            return socket.create_connection((pinned_ipv4, address[1]), timeout, source_address)

        self._create_connection = connect_ipv4


class _PinnedHTTPSHandler(HTTPSHandler):
    def __init__(self, ipv4: str):
        super().__init__()
        self.ipv4 = ipv4

    def https_open(self, request):
        connection = partial(_PinnedHTTPSConnection, pinned_ipv4=self.ipv4)
        return self.do_open(connection, request, context=ssl.create_default_context())


def _aster_openers(host: str):
    """Return ordinary or per-address HTTPS openers without changing system DNS."""
    if host != "sapi.asterdex.com" or getproxies().get("https"):
        return [(build_opener(_NoRedirect()), REQUEST_TIMEOUT)]
    try:
        answers = socket.getaddrinfo(host, 443, socket.AF_INET, socket.SOCK_STREAM)
        addresses = tuple(dict.fromkeys(answer[4][0] for answer in answers))
    except OSError:
        addresses = ()
    if not addresses:
        return [(build_opener(_NoRedirect()), REQUEST_TIMEOUT)]
    per_attempt = max(1.0, REQUEST_TIMEOUT / len(addresses))
    return [(build_opener(ProxyHandler({}), _PinnedHTTPSHandler(address), _NoRedirect()), per_attempt)
            for address in addresses]


def _amount(value: object, *, positive: bool = False) -> str | None:
    if not isinstance(value, (str, Decimal)) and type(value) is not int:
        return None
    raw = str(value)
    if not DECIMAL_TEXT.fullmatch(raw):
        return None
    amount = Decimal(raw)
    if positive and amount == 0:
        return None
    text = format(amount, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def _market_row(payload: dict, status_key: str, rows_key: str) -> dict:
    status = payload.get(status_key)
    rows = payload.get(rows_key)
    if type(status) is not int or status != 0 or not isinstance(rows, list) or len(rows) != 1:
        raise ValueError("Unexpected market response")
    if not isinstance(rows[0], dict):
        raise ValueError("Missing market row")
    return rows[0]


def _normalize(exchange: str, host: str, payload: object, received: datetime) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("Expected a market response object")
    received = received.replace(microsecond=received.microsecond // 1000 * 1000)
    if exchange == "KTX":
        row = _market_row(payload, "state", "result")
        if (row.get("product") != "MARS_USDT" or row.get("base", "MARS") != "MARS"
                or row.get("quote", "USDT") != "USDT"):
            raise ValueError("Unexpected KTX trading pair")
        last = row.get("last", row.get("Last"))
        volume, turnover, stamp = row.get("volume"), row.get("amount"), row.get("time")
    elif exchange == "LBank":
        row = _market_row(payload, "error_code", "data")
        ticker = row.get("ticker")
        if row.get("symbol") != "marschain_usdt" or not isinstance(ticker, dict):
            raise ValueError("Unexpected LBank trading pair")
        last, volume, turnover = ticker.get("latest"), ticker.get("vol"), ticker.get("turnover")
        stamp = row.get("timestamp")
    else:
        if (payload.get("symbol") != "MARSUSDT"
                or payload.get("baseAsset") != "MARS"
                or payload.get("quoteAsset") != "USDT"):
            raise ValueError("Unexpected Aster trading pair")
        last = payload.get("lastPrice")
        volume = payload.get("volume")
        turnover = payload.get("quoteVolume")
        stamp = payload.get("closeTime")
    price = _amount(last, positive=True)
    if price is None or not MILLISECONDS.fullmatch(str(stamp)):
        raise ValueError("Invalid market price or timestamp")
    source = datetime.fromtimestamp(int(stamp) / 1000, timezone.utc)
    if not 2010 <= source.year <= 2100 or source > received + MAX_CLOCK_SKEW:
        raise ValueError("Market timestamp is outside the supported time range")
    return {
        "exchange": exchange,
        "symbol": "MARS/USDT",
        "status": "stale" if received - source > STALE_AFTER else "ok",
        "price_usdt": price,
        "base_volume_24h": _amount(volume),
        "quote_turnover_24h_usdt": _amount(turnover),
        "source_at": source.isoformat(timespec="milliseconds"),
        "source_time_kind": MARKETS[exchange][0],
        "received_at": received.isoformat(timespec="milliseconds"),
        "source_host": host,
    }


def _fetch(exchange: str, host: str, path: str, *, timeout: float = REQUEST_TIMEOUT) -> dict | None:
    url = f"https://{host}{path}"
    request = Request(url, headers={"Accept": "application/json", "Cache-Control": "no-cache",
                                    "User-Agent": "MarsChainRank/1 market quote check"})
    for opener, attempt_timeout in _aster_openers(host):
        try:
            with opener.open(request, timeout=min(timeout, attempt_timeout)) as response:
                if response.status != 200 or response.geturl() != url:
                    continue
                body = response.read(MAX_BODY_BYTES + 1)
            if len(body) > MAX_BODY_BYTES:
                continue
            received = datetime.now(timezone.utc)
            return _normalize(exchange, host, json.loads(body, parse_float=Decimal), received)
        except (OSError, ValueError, OverflowError, RecursionError, HTTPException):
            continue
    return None


def _depth_rows(exchange: str, payload: object) -> tuple[list, list, str]:
    if not isinstance(payload, dict):
        raise ValueError("Expected a depth response object")
    if exchange == "KTX":
        if payload.get("state") != 0 or not isinstance(payload.get("result"), dict):
            raise ValueError("Unexpected KTX depth response")
        data = payload["result"]
        asks, bids, stamp = data.get("a"), data.get("b"), data.get("t")
    elif exchange == "LBank":
        if payload.get("error_code") != 0 or not isinstance(payload.get("data"), dict):
            raise ValueError("Unexpected LBank depth response")
        data = payload["data"]
        asks, bids, stamp = data.get("asks"), data.get("bids"), data.get("timestamp")
    else:
        asks, bids = payload.get("asks"), payload.get("bids")
        stamp = payload.get("T", payload.get("E"))
    if (not isinstance(asks, list) or not isinstance(bids, list)
            or not MILLISECONDS.fullmatch(str(stamp))):
        raise ValueError("Invalid depth rows or timestamp")
    return asks, bids, str(stamp)


def _depth_total(rows: list) -> tuple[str, int]:
    grouped: dict[Decimal, Decimal] = {}
    step = Decimal("0.01")
    for row in rows:
        if not isinstance(row, list) or len(row) != 2:
            raise ValueError("Invalid depth level")
        price = _amount(row[0], positive=True)
        quantity = _amount(row[1], positive=True)
        if price is None or quantity is None:
            raise ValueError("Invalid depth amount")
        bucket = (Decimal(price) / step).to_integral_value(rounding=ROUND_FLOOR) * step
        grouped[bucket] = grouped.get(bucket, Decimal(0)) + Decimal(quantity)
    total = sum(grouped.values(), Decimal(0))
    return _amount(total), len(grouped)


def _fetch_depth(exchange: str, host: str, path: str, *, timeout: float = REQUEST_TIMEOUT) -> dict | None:
    url = f"https://{host}{path}"
    request = Request(url, headers={"Accept": "application/json", "Cache-Control": "no-cache",
                                    "User-Agent": "MarsChainRank/1 public depth check"})
    for opener, attempt_timeout in _aster_openers(host):
        try:
            with opener.open(request, timeout=min(timeout, attempt_timeout)) as response:
                if response.status != 200 or response.geturl() != url:
                    continue
                body = response.read(MAX_BODY_BYTES + 1)
            if len(body) > MAX_BODY_BYTES:
                continue
            now = datetime.now(timezone.utc)
            received = now.replace(microsecond=now.microsecond // 1000 * 1000)
            asks, bids, stamp = _depth_rows(exchange, json.loads(body, parse_float=Decimal))
            source = datetime.fromtimestamp(int(stamp) / 1000, timezone.utc)
            if not 2010 <= source.year <= 2100 or source > received + MAX_CLOCK_SKEW:
                raise ValueError("Depth timestamp is outside the supported time range")
            buy, buy_levels = _depth_total(bids)
            sell, sell_levels = _depth_total(asks)
            return {"depth_status": "stale" if received - source > STALE_AFTER else "ok",
                    "buy_depth_mars": buy, "sell_depth_mars": sell,
                    "buy_depth_levels": buy_levels, "sell_depth_levels": sell_levels,
                    "depth_group": "0.01", "depth_source_at": source.isoformat(timespec="milliseconds"),
                    "depth_received_at": received.isoformat(timespec="milliseconds"),
                    "source_host": host}
        except (OSError, ValueError, OverflowError, RecursionError, HTTPException):
            continue
    return None


def _unavailable(exchange: str) -> dict:
    return {"exchange": exchange, "symbol": "MARS/USDT", "status": "unavailable",
            "price_usdt": None, "base_volume_24h": None, "quote_turnover_24h_usdt": None,
            "source_at": None, "source_time_kind": MARKETS[exchange][0],
            "received_at": None, "source_host": None,
            "depth_status": "unavailable", "buy_depth_mars": None, "sell_depth_mars": None,
            "buy_depth_levels": None, "sell_depth_levels": None, "depth_group": "0.01",
            "depth_source_at": None, "depth_received_at": None}


def collect_quotes(*, direct_aster: bool = True) -> dict:
    """Check the documented endpoints concurrently and keep each market separate."""
    checked_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    deadline = monotonic() + COLLECTION_TIMEOUT
    direct_markets = {name for name in MARKETS if name != "Aster" or direct_aster}
    targets = [("ticker", exchange, host, path) for exchange, (_, hosts, path) in MARKETS.items()
               if exchange in direct_markets for host in hosts]
    targets += [("depth", exchange, host, path) for exchange, (hosts, path) in DEPTH_MARKETS.items()
                if exchange in direct_markets for host in hosts]
    observations = {"ticker": {exchange: [] for exchange in MARKETS},
                    "depth": {exchange: [] for exchange in DEPTH_MARKETS}}
    can_retry = {(kind, exchange) for kind in ("ticker", "depth") for exchange in direct_markets}
    pool = ThreadPoolExecutor(max_workers=len(targets))
    try:
        pending = {}
        for kind, exchange, host, path in targets:
            function = _fetch if kind == "ticker" else _fetch_depth
            pending[pool.submit(function, exchange, host, path)] = (kind, exchange)
        while pending:
            complete, _ = wait(pending, timeout=max(0, deadline - monotonic()), return_when=FIRST_COMPLETED)
            if not complete:
                break
            for future in complete:
                kind, exchange = pending.pop(future)
                quote = future.result()
                if quote is not None:
                    observations[kind][exchange].append(quote)
            remaining = deadline - monotonic()
            if remaining >= 2:
                for kind, exchange in can_retry.difference(pending.values()):
                    if not observations[kind][exchange]:
                        config = MARKETS if kind == "ticker" else DEPTH_MARKETS
                        path = config[exchange][2 if kind == "ticker" else 1]
                        function = _fetch if kind == "ticker" else _fetch_depth
                        future = pool.submit(function, exchange, RETRY_HOSTS[exchange], path,
                                             timeout=min(REQUEST_TIMEOUT, remaining))
                        pending[future] = (kind, exchange)
                        can_retry.remove((kind, exchange))
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    quotes = []
    for exchange in MARKETS:
        best = max(observations["ticker"][exchange], default=None, key=lambda item: (
            item["status"] == "ok", sum(item[key] is not None for key in AMOUNT_FIELDS), item["source_at"],
            -MARKETS[exchange][1].index(item["source_host"])))
        quote = best or _unavailable(exchange)
        depth = max(observations["depth"][exchange], default=None, key=lambda item: (
            item["depth_status"] == "ok", item["buy_depth_mars"] is not None,
            item["depth_source_at"], -DEPTH_MARKETS[exchange][0].index(item["source_host"])))
        if depth:
            quote.update({key: depth[key] for key in DEPTH_FIELDS})
        quotes.append(quote)
    return {"checked_at": checked_at, "quotes": quotes}


def _timestamp(value: object) -> datetime:
    if not isinstance(value, str) or not UTC_TIMESTAMP.fullmatch(value):
        raise ValueError("Invalid exchange snapshot timestamp")
    timestamp = datetime.fromisoformat(value)
    if timestamp.year < 2010 or timestamp.year > 2100:
        raise ValueError("Exchange snapshot timestamp is outside the supported time range")
    return timestamp


def validate_public_snapshot(value: object, *, now: datetime | None = None) -> dict:
    """Validate the exact public schema before loading or publishing a snapshot."""
    if (not isinstance(value, dict) or set(value) != {"schema", "checked_at", "quotes"}
            or type(value["schema"]) is not int or value["schema"] != 1):
        raise ValueError("Invalid exchange snapshot envelope")
    checked_at = _timestamp(value["checked_at"])
    current = datetime.now(timezone.utc) if now is None else now
    if checked_at > current + MAX_CLOCK_SKEW:
        raise ValueError("Exchange collection time is in the future")
    quotes = value["quotes"]
    if not isinstance(quotes, list) or len(quotes) != len(MARKETS):
        raise ValueError("Invalid exchange snapshot markets")
    for exchange, quote in zip(MARKETS, quotes):
        if (not isinstance(quote, dict) or set(quote) != PUBLIC_QUOTE_FIELDS
                or quote["exchange"] != exchange or quote["symbol"] != "MARS/USDT"
                or quote["source_time_kind"] != MARKETS[exchange][0]):
            raise ValueError("Invalid exchange quote identity")
        earliest = checked_at - ASTER_GITHUB_MAX_AGE if exchange == "Aster" else checked_at
        latest = min(current, checked_at + timedelta(seconds=COLLECTION_TIMEOUT)) + MAX_CLOCK_SKEW
        # The order book is independently usable even if there is no ticker.
        for prefix in ("", "depth_"):
            status = quote[prefix + "status"]
            if status == "unavailable":
                if any(quote[prefix + key] is not None for key in ("source_at", "received_at")):
                    raise ValueError("Unavailable observation carries times")
                continue
            if status not in ("ok", "stale", "retained"):
                raise ValueError("Invalid exchange observation status")
            source = _timestamp(quote[prefix + "source_at"])
            received = _timestamp(quote[prefix + "received_at"])
            if received > latest or source > min(received, current) + MAX_CLOCK_SKEW:
                raise ValueError("Exchange observation clocks are inconsistent")
            if status != "retained" and (received < earliest or (status == "stale") != (received - source > STALE_AFTER)):
                raise ValueError("Exchange observation age and status disagree")
        for key in AMOUNT_FIELDS:
            amount = quote[key]
            price = key == "price_usdt"
            if quote["status"] == "unavailable":
                if amount is not None:
                    raise ValueError("Unavailable exchange quote carries amounts")
            elif (price or amount is not None) and (not isinstance(amount, str) or amount != _amount(amount, positive=price)):
                raise ValueError("Invalid exchange quote amount")
        if quote["depth_group"] != "0.01":
            raise ValueError("Unsupported exchange depth grouping")
        depth_status = quote["depth_status"]
        if depth_status == "unavailable":
            if any(quote[key] is not None for key in ("buy_depth_mars", "sell_depth_mars",
                                                      "buy_depth_levels", "sell_depth_levels",
                                                      "depth_source_at", "depth_received_at")):
                raise ValueError("Unavailable exchange depth carries values")
        else:
            for key in ("buy_depth_mars", "sell_depth_mars"):
                amount = quote[key]
                if not isinstance(amount, str) or amount != _amount(amount):
                    raise ValueError("Invalid exchange depth amount")
            for key in ("buy_depth_levels", "sell_depth_levels"):
                if type(quote[key]) is not int or not 0 <= quote[key] <= 1000:
                    raise ValueError("Invalid exchange depth level count")
    return {"schema": 1, "checked_at": value["checked_at"], "quotes": [dict(quote) for quote in quotes]}


def load_public_snapshot(root: Path, *, now: datetime | None = None) -> dict | None:
    path = root / "state" / SNAPSHOT_FILE
    try:
        metadata = path.lstat()
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_size > MAX_SNAPSHOT_BYTES:
            return None
        with path.open("rb") as file:
            data = file.read(MAX_SNAPSHOT_BYTES + 1)
        if len(data) <= MAX_SNAPSHOT_BYTES:
            value = json.loads(data)
            # Keep the two-venue snapshot from before Aster was added usable
            # during the first server collection after the code update. The
            # missing venue starts unavailable and can be replaced by its first
            # successful observation without discarding older KTX/LBank data.
            if isinstance(value, dict) and isinstance(value.get("quotes"), list):
                exchanges = [item.get("exchange") for item in value["quotes"] if isinstance(item, dict)]
                if exchanges == ["KTX", "LBank"]:
                    blank = _unavailable("Aster")
                    value = {**value, "quotes": [*value["quotes"], {k: blank[k] for k in PUBLIC_QUOTE_FIELDS}]}
            return validate_public_snapshot(value, now=now)
    except (OSError, ValueError, RecursionError):
        pass
    return None


def validate_aster_github_receipt(data: object, *, now: datetime | None = None) -> dict:
    """Validate a single fresh GitHub receipt against the regular public schema."""
    now = datetime.now(timezone.utc) if now is None else now
    if not isinstance(data, dict) or set(data) != {"schema", "slot", "request_commit", "checked_at", "quote"}:
        raise ValueError("Invalid Aster GitHub receipt envelope")
    slot = data["slot"]
    commit = data["request_commit"]
    if (type(slot) is not int or slot < 0 or slot % 120
            or not isinstance(commit, str) or not re.fullmatch(r"[a-f0-9]{40}", commit)):
        raise ValueError("Invalid Aster GitHub request identity")
    checked = _timestamp(data["checked_at"])
    if not 0 <= checked.timestamp() - slot < 120 or not -MAX_CLOCK_SKEW <= now - checked <= ASTER_GITHUB_MAX_AGE:
        raise ValueError("Aster GitHub receipt is outside its freshness window")
    quote = data["quote"]
    blanks = [{key: value[key] for key in PUBLIC_QUOTE_FIELDS}
              for value in (_unavailable("KTX"), _unavailable("LBank"))]
    validate_public_snapshot({"schema": data["schema"], "checked_at": data["checked_at"],
                              "quotes": [*blanks, quote]}, now=now)
    if (quote["status"] != "ok" or quote["depth_status"] != "ok"
            or not all(checked <= _timestamp(quote[field]) <= checked + timedelta(seconds=COLLECTION_TIMEOUT)
                       for field in ("received_at", "depth_received_at"))
            or now - min(_timestamp(quote[field]) for field in ("source_at", "depth_source_at")) > STALE_AFTER):
        raise ValueError("Aster GitHub receipt must contain current quote and depth")
    return data


def _read_aster_receipt(state: Path, checked_at: str) -> dict | None:
    try:
        path = state / ASTER_GITHUB_FILE
        if not stat.S_ISREG(path.lstat().st_mode):
            return None
        with path.open("rb") as file:
            raw = file.read(MAX_SNAPSHOT_BYTES + 1)
        if len(raw) > MAX_SNAPSHOT_BYTES:
            return None
        return validate_aster_github_receipt(json.loads(raw), now=_timestamp(checked_at))
    except (OSError, ValueError, RecursionError):
        return None


def _last_publication(root: Path, now: datetime) -> dict | None:
    """Use the publisher's atomic local output as a restart-safe high-water mark."""
    path = root / "site/data/latest.json"
    try:
        meta = path.lstat()
        if not stat.S_ISREG(meta.st_mode) or meta.st_size > MAX_PUBLICATION_BYTES:
            return None
        with path.open("rb") as stream:
            body = stream.read(MAX_PUBLICATION_BYTES + 1)
        if len(body) <= MAX_PUBLICATION_BYTES:
            document = json.loads(body)
            if isinstance(document, dict):
                return validate_public_snapshot(document.get("exchange_quotes"), now=now)
    except (OSError, ValueError, RecursionError):
        pass
    return None


def _observation_time(quote: dict, prefix: str) -> tuple[str, str]:
    # All inputs use the validated UTC millisecond format.
    return quote[prefix + "source_at"] or "", quote[prefix + "received_at"] or ""


def _retain_newer(quote: dict, previous: dict) -> dict:
    """Compare the two source clocks separately, preserving the original receipt times."""
    result = dict(quote)
    for prefix, fields in (("", (*AMOUNT_FIELDS, "source_at", "received_at")), ("depth_", DEPTH_FIELDS)):
        if _observation_time(previous, prefix) > _observation_time(quote, prefix):
            result.update({key: previous[key] for key in fields})
            result[prefix + "status"] = "retained"
    return result


def _retained(quote: dict) -> dict:
    result = dict(quote)
    for key in ("status", "depth_status"):
        if result[key] != "unavailable":
            result[key] = "retained"
    return result


def load_publication_snapshot(root: Path, *, now: datetime | None = None) -> dict | None:
    """Never roll back an already published observation if collection stalls."""
    now = datetime.now(timezone.utc) if now is None else now
    snapshot = load_public_snapshot(root, now=now)
    previous = _last_publication(root, now)
    receipt = _read_aster_receipt(root / "state", now.isoformat(timespec="milliseconds"))
    if snapshot is None:
        if previous:
            snapshot = {**previous, "quotes": [_retained(q) for q in previous["quotes"]]}
        elif receipt:
            blanks = [_unavailable(name) for name in MARKETS]
            snapshot = {"schema": 1, "checked_at": receipt["checked_at"],
                        "quotes": [{k: q[k] for k in PUBLIC_QUOTE_FIELDS} for q in blanks]}
        else:
            return None

    checked = snapshot["checked_at"]
    quotes = [dict(q) for q in snapshot["quotes"]]
    if receipt:
        prior, fresh = quotes[-1], receipt["quote"]
        # A valid same-slot receipt remains usable on subsequent publications,
        # including when the collector file is missing. Only replace the side
        # whose own source and receipt clocks win the comparison.
        if any(_observation_time(fresh, p) >= _observation_time(prior, p) for p in ("", "depth_")):
            # A relay may keep working while the other collector is down. Use
            # the real relay check time if it no longer fits the polling window.
            latest = _timestamp(checked) + timedelta(seconds=COLLECTION_TIMEOUT) + MAX_CLOCK_SKEW
            if max(_timestamp(fresh[k]) for k in ("received_at", "depth_received_at")) > latest:
                checked = receipt["checked_at"]
                quotes = [_retained(q) for q in quotes]
            quotes[-1] = _retain_newer(fresh, prior)

    if previous:
        if checked < previous["checked_at"]:
            checked = previous["checked_at"]
            quotes = [_retained(q) for q in quotes]
        quotes = [_retain_newer(q, last) for q, last in zip(quotes, previous["quotes"])]
    for quote in quotes:
        for prefix in ("", "depth_"):
            if quote[prefix + "status"] == "ok" and (
                    now - _timestamp(quote[prefix + "received_at"]) > RECEIPT_LATE_AFTER
                    or now - _timestamp(quote[prefix + "source_at"]) > STALE_AFTER):
                quote[prefix + "status"] = "retained"
    try:
        return validate_public_snapshot({"schema": 1, "checked_at": checked, "quotes": quotes}, now=now)
    except ValueError:
        # The ranking must still publish if separately valid inputs cannot be combined.
        fallback = previous or snapshot
        return {**fallback, "quotes": [_retained(q) for q in fallback["quotes"]]}


def update_quotes(root: Path, *, aster_github: bool = False) -> dict:
    """Write one collection result while preserving each venue's last valid receipt."""
    state = root / "state"
    state.mkdir(parents=True, exist_ok=True)
    with (state / "exchange-quotes.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        previous = load_public_snapshot(root)
        result = collect_quotes(direct_aster=False) if aster_github else collect_quotes()
        if aster_github:
            receipt = _read_aster_receipt(state, result["checked_at"])
            if receipt is not None:
                result["quotes"][-1] = receipt["quote"]
        if previous and result["checked_at"] < previous["checked_at"]:
            return previous
        prior_quotes = {quote["exchange"]: quote for quote in previous["quotes"]} if previous else {}
        quotes = []
        for item in result["quotes"]:
            quote = {key: item.get(key) for key in PUBLIC_QUOTE_FIELDS}
            quote.update({"depth_status": quote.get("depth_status") or "unavailable",
                          "buy_depth_mars": quote.get("buy_depth_mars"),
                          "sell_depth_mars": quote.get("sell_depth_mars"),
                          "buy_depth_levels": quote.get("buy_depth_levels"),
                          "sell_depth_levels": quote.get("sell_depth_levels"),
                          "depth_group": quote.get("depth_group") or "0.01",
                          "depth_source_at": quote.get("depth_source_at"),
                          "depth_received_at": quote.get("depth_received_at")})
            prior = prior_quotes.get(quote["exchange"])
            quotes.append(_retain_newer(quote, prior) if prior else quote)
        snapshot = validate_public_snapshot({"schema": 1, "checked_at": result["checked_at"], "quotes": quotes})
        atomic_json(state / SNAPSHOT_FILE, snapshot)
        return snapshot


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--once", action="store_true", required=True, help="Run one collection and exit")
    parser.add_argument("--aster-github", action="store_true", help="Read Aster from the server GitHub receipt")
    args = parser.parse_args()
    try:
        snapshot = update_quotes(args.root.expanduser().resolve(), aster_github=args.aster_github)
    except BlockingIOError:
        print(json.dumps({"state": "busy"}))
        return
    markets = {
        quote["exchange"]: {key: quote[key] for key in ("status", "source_at", "received_at")}
        for quote in snapshot["quotes"]
    }
    print(json.dumps({"checked_at": snapshot["checked_at"], "markets": markets}), flush=True)


if __name__ == "__main__":
    main()
