"""One opt-in check, a new scratch journal, five fixed executables and no restored grant."""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from .p2_limit_book import LimitBook
from .p2_limits import EXPECTED, Probe


def run_limits() -> dict[str, object]:
    start = datetime(2027, 1, 12, 1, 0, tzinfo=UTC)
    outcomes = ["skipped"] * len(Probe)
    result: dict[str, object] = {
        "version": "B-IMPACT/1",
        "state": "incomplete",
        "outcomes": outcomes,
        "b": [],
        "d": [],
        "boundaries": 0,
        "revoked": False,
    }
    with TemporaryDirectory(prefix="stock-impact-") as temp:
        folder = Path(temp)
        with LimitBook(folder) as ledger:
            ledger.begin(start)
            initial = ledger.plan(1, Probe.ORIGINAL, start, trial=True)
            if initial.state != "blocked":
                raise RuntimeError("不应沿用许可")
            for n, probe in enumerate(Probe, 2):
                at = start + timedelta(seconds=n)
                ledger.plan(n, probe, at)
                record = ledger.run(n, at)
                if not record:
                    raise RuntimeError("缺少复核记录")
                outcomes[n - 2] = record.state
                if record.state != EXPECTED[probe].value:
                    return result
                if probe is Probe.ORIGINAL:
                    result.update(b=list(record.values), boundaries=14)
                elif probe is Probe.SENSITIVITY:
                    result.update(d=list(record.values))
            at = start + timedelta(seconds=7)
            if not ledger.approve(at) or ledger.run(1, at) != initial:
                raise RuntimeError("复核不完整，或旧申请被重启")
            if ledger.plan(7, Probe.ORIGINAL, at, trial=True).state != "queued":
                raise RuntimeError("试算未排队")
            ledger.stop(at)
        with LimitBook(folder) as other:
            other.begin(at)
            pending = other.run(7, at)
            fresh = other.plan(8, Probe.ORIGINAL, at, trial=True)
            if not pending or pending.state != "revoked" or fresh.state != "blocked":
                raise RuntimeError("旧许可未撤回")
            other.stop(at)
    result.update(state="verified", revoked=True)
    return result
