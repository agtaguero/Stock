"""Two short invented CSVs. Codes are format examples and identify no live feed."""

from datetime import datetime, timedelta

from .instruments import SHANGHAI
from .quote_evidence import COLUMNS


def synthetic() -> tuple[bytes, bytes, datetime, datetime]:
    origin = datetime(2026, 2, 26, 10, tzinfo=SHANGHAI)

    def row(second: int, *, delay: int = 0, **edits: str) -> dict[str, str]:
        event = origin + timedelta(seconds=second)
        stamp = event.isoformat()
        return {
            "source_id": "SRC01",
            "symbol": "600001.SH",
            "trade_date": origin.date().isoformat(),
            "event_at": stamp,
            "published_at": stamp,
            "received_at": stamp,
            "available_at": (event + timedelta(seconds=delay)).isoformat(),
            "last_fen": "1000",
            "pre_close_fen": "990",
            "status": "trading",
            "adjustment": "raw",
            "scope": "common",
            "revision": "1",
        } | edits

    def csv(source: str, rows: list[dict[str, str]]) -> bytes:
        header = COLUMNS + ",scope,revision"
        body = [",".join((entry | {"source_id": source}).values()) for entry in rows]
        return ("\n".join([header, *body]) + "\n").encode()

    left = [
        row(1),
        row(1, delay=3),
        row(2),
        row(3),
        row(5),
        row(6),
        row(7),
        row(8),
        row(1, scope="private", last_fen="5000"),
        row(9, event_at=""),
        row(10, delay=10),
        row(11),
        row(11, revision="2", last_fen="1020", delay=2),
        row(12),
        row(12, revision="2", last_fen="1030", delay=49),
        row(13, delay=31),
    ]
    right = [
        row(1),
        row(2, last_fen="1010"),
        row(4, last_fen="1015"),
        row(5, adjustment="qfq", last_fen="1010"),
        row(6, pre_close_fen="980", last_fen="1010"),
        row(7, status="halted", last_fen=""),
        row(8, event_at=(origin + timedelta(seconds=8)).isoformat(timespec="milliseconds")),
        row(11),
        row(12),
    ]
    return (
        csv("SRC01", left),
        csv("SRC02", right),
        origin + timedelta(hours=1),
        origin + timedelta(minutes=1),
    )
