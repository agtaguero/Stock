"""A manual, non-persistent comparison of two public daily-bar examples."""

import json
import os
import re
import tempfile
from contextlib import redirect_stderr, redirect_stdout
from datetime import UTC, date, datetime, timedelta, timezone
from decimal import Decimal
from io import StringIO
from sys import argv
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

MARKETS = {"SH": "600667", "SZ": "000001"}
SHANGHAI = timezone(timedelta(hours=8))
LIMIT = 128 * 1024
KEYS = ("open", "high", "low", "close")
type Bar = tuple[Decimal, Decimal, Decimal, Decimal]
type Series = dict[date, Bar]


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch(url: str) -> dict:
    request = Request(url, headers={"Accept": "application/json", "Cache-Control": "no-store"})
    with build_opener(NoRedirect).open(request, timeout=15) as response:
        if response.status != 200:
            raise ValueError
        raw = response.read(LIMIT + 1)
        if len(raw) > LIMIT:
            raise ValueError
    document = json.loads(raw, parse_float=Decimal)
    if not isinstance(document, dict):
        raise ValueError
    return document


def price(value: object) -> Decimal:
    if type(value) not in (str, int, Decimal) or not re.fullmatch(
        r"[0-9]{1,12}(?:\.[0-9]{1,12})?", str(value)
    ):
        raise ValueError
    result = Decimal(str(value))
    if result <= 0:
        raise ValueError
    return result


def bar(opening, high, low, closing) -> Bar:
    o, h, lo, c = map(price, (opening, high, low, closing))
    if not (lo <= o <= h and lo <= c <= h):
        raise ValueError
    return o, h, lo, c


def check_symbol(record: dict, symbol: str) -> None:
    for key in ("symbol", "code"):
        value = record.get(key)
        if value is not None and str(value).upper() not in {
            symbol,
            symbol[:6],
            symbol[-2:] + symbol[:6],
        }:
            raise ValueError


def prior(rows: list[tuple[date, Bar]], today: date, *, newest_first: bool) -> Series:
    dates = [day for day, _ in rows]
    if not 1 <= len(dates) <= 30 or max(dates) > today or len(set(dates)) != len(dates):
        raise ValueError
    if dates != sorted(dates, reverse=True) and (newest_first or dates != sorted(dates)):
        raise ValueError
    # Never compare a possibly incomplete current session with an end-of-day record.
    return {day: values for day, values in rows if day < today}


def quote(document: dict, symbol: str, today: date) -> Series:
    if (
        document.get("ok") is not True
        or document.get("endpoint") != "quote"
        or document.get("stale", False) is not False
        or document.get("degraded", False) is not False
        or not isinstance(document.get("data"), list)
    ):
        raise ValueError
    check_symbol(document, symbol)
    rows = []
    for row in document["data"]:
        check_symbol(row, symbol)
        day = date.fromisoformat(row["date"])
        if day.isoformat() != row["date"]:
            raise ValueError
        rows.append((day, bar(row["open"], row["high"], row["low"], row["last"])))
    return prior(rows, today, newest_first=True)


def history(document: dict, symbol: str, today: date) -> Series:
    if document.get("error") or document.get("code") not in (None, 0, 200):
        raise ValueError
    check_symbol({"symbol": document.get("symbol")}, symbol)
    data = document["data"]
    check_symbol(data, symbol)
    columns = [data[name] for name in ("timestamp", *KEYS)]
    if not all(isinstance(col, list) and len(col) == len(columns[0]) for col in columns):
        raise ValueError
    rows = []
    for ts, opening, high, low, closing in zip(*columns, strict=True):
        if type(ts) is not int or not 10**12 <= ts < 4 * 10**12:
            raise ValueError
        day = datetime.fromtimestamp(ts // 1000, SHANGHAI).date()
        rows.append((day, bar(opening, high, low, closing)))
    return prior(rows, today, newest_first=False)


def compare(a: Series, b: Series) -> dict:
    shared = a.keys() & b.keys()
    if not shared:
        raise ValueError
    differences = {key: sum(a[day][i] != b[day][i] for day in shared) for i, key in enumerate(KEYS)}
    return {
        "commonDays": len(shared),
        "quoteOnlyDays": len(a) - len(shared),
        "historyOnlyDays": len(b) - len(shared),
        "equalOhlcDays": sum(a[day] == b[day] for day in shared),
        "differences": differences,
    }


def daily_columns(symbol: str) -> dict:
    # The official SDK can inherit a key and a base URL from the environment.
    # Refuse inherited credentials, explicitly pick the free host and send one request.
    if os.environ.get("TICKFLOW_API_KEY"):
        raise ValueError
    from tickflow import TickFlow

    with (
        tempfile.TemporaryDirectory() as directory,
        redirect_stdout(StringIO()),
        redirect_stderr(StringIO()),
        TickFlow.free(
            base_url="https://free-api.tickflow.org", timeout=15, max_retries=0, cache_dir=directory
        ) as client,
    ):
        columns = client.klines.get(
            symbol, period="1d", count=30, adjust="none", as_dataframe=False
        )
    # Compare decimal representations of the SDK values, never round to fen.
    return {"data": json.loads(json.dumps(columns, allow_nan=False), parse_float=Decimal)}


def shanghai_today() -> date:
    return datetime.now(UTC).astimezone(SHANGHAI).date()


def main(market: str) -> int:
    # No user-defined URL, API key, retry, cookie jar, data files or raw error logging.
    stage = "input"
    try:
        code = MARKETS[market]
        symbol = code + "." + market
        today = shanghai_today()
        stage = "history"
        b = history(daily_columns(symbol), symbol, today)
        stage = "quote"
        a = quote(
            fetch("https://api.ashareapi.com/v1/quote?code=" + market.lower() + code), symbol, today
        )
        stage = "alignment"
        summary = compare(a, b)
    except HTTPError as exc:
        print(stage, "HTTP", exc.code)
        return 1
    except OSError:
        print(stage, "network error")
        return 1
    except ModuleNotFoundError:
        print("Install the isolated quote-check dependencies first")
        return 1
    except Exception as exc:
        status = getattr(exc, "status_code", None)
        if type(status) is int and 400 <= status <= 599:
            print(stage, "HTTP", status)
        else:
            print(stage, "unavailable, invalid, or no prior overlap")
        return 1
    print("Daily comparison", json.dumps(summary, sort_keys=True))
    if summary["commonDays"] != summary["equalOhlcDays"]:
        print("::warning::Historical differences need review. No source selected.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(argv[1] if len(argv) == 2 else ""))
