"""Replay the same monthly orders with optional, channel-bound summary formats."""

import json
import os
from datetime import timedelta
from email import policy
from email.parser import BytesParser
from pathlib import Path
from tempfile import TemporaryDirectory

from services.following.p2_digests import Digest, DigestRelay, Identity, Mode, Period
from services.following.p2_envelopes import FROM, TO, TOPIC
from services.following.p2_queue import CHANNELS, Message

from .p2_transport import required, two_days, verify
from .p2_wire import dsn, round_trip

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/digests.json"
BEFORE = Period.WEEK.start - timedelta(seconds=1)
YES = Identity.VERIFIED


def enable(q: DigestRelay, mode: Mode) -> None:
    for channel in CHANNELS:
        q.follow(channel, True, BEFORE)
        for frequency in ("daily", "weekly"):
            verify(
                q.configure_report(
                    channel, frequency, mode if channel == "email" else "brief", BEFORE
                )
            )


def inspect(result: Digest) -> dict:
    if result.channel == "email":
        email = BytesParser(policy=policy.default.clone(raise_on_defect=True)).parsebytes(
            result.content
        )
        verify(str(email["To"]) == TO and str(email["From"]) == FROM)
        verify(email.get_content_type() == "text/plain" and not email.is_multipart())
        verify(
            not any(
                email.get_all(k)
                for k in ("Cc", "Bcc", "Reply-To", "List-Unsubscribe", "In-Reply-To")
            )
        )
        title = str(email["Subject"])
        body = email.get_content().replace("\r\n", "\n").strip()
    else:
        phone = json.loads(result.content)
        verify(phone.keys() == {"topic", "title", "message"} and phone["topic"] == TOPIC)
        title, body = phone["title"], phone["message"]
    verify(not any(s in title + body for s in ("@", "http", "元", "股", "https", "持仓", "密码")))
    verify(
        result.confirmed + result.accepted + result.unknown + result.failed + result.untouched
        == result.notices
    )
    return {
        "period": result.period.value,
        "channel": result.channel,
        "mode": result.mode,
        "title": title,
        "body": body,
        "notices": result.notices,
        "attempts": result.attempts,
        "confirmed": result.confirmed,
        "accepted": result.accepted,
        "unknown": result.unknown,
        "failed": result.failed,
        "untouched": result.untouched,
        "corrections": result.corrections,
    }


def ordinary(path: Path, mode: Mode) -> dict:
    path.mkdir()
    with DigestRelay(path) as q:
        enable(q, mode)
    two_days(path, DigestRelay)
    results = {}
    for period in Period:
        # First report deliberately assembled after the two orders have both closed.
        clock = max(period.end, Message.SELL_CORRECTION.start + timedelta(minutes=5))
        with DigestRelay(path) as q:
            before = [q.receipts(order) for order in (Message.BUY_ORDER, Message.SELL_ORDER)]
            group = {}
            for channel in CHANNELS:
                access = YES if channel == "email" and mode == "detail" else Identity.ABSENT
                view = q.prepare(period, channel, clock, access)
                if not view:
                    raise ValueError("报告没有准备好")
                item = q.hand_report(view, clock, access)
                if not item:
                    raise ValueError("报告未交接")
                group[channel] = inspect(item)
                verify(q.hand_report(view, clock, access) is None)
                verify(q.prepare(period, channel, clock, access) is None)
            results[period.value] = group
            verify(
                before == [q.receipts(order) for order in (Message.BUY_ORDER, Message.SELL_ORDER)]
            )
    with DigestRelay(path) as q:
        verify(q.issued() == 6)
    return results


def late(path: Path, shift: int) -> dict:
    # Separate single-order control. Hold M10.1's valid proof across Shanghai midnight.
    path.mkdir()
    order = Message.SELL_ORDER
    seen = Period.SECOND.end + timedelta(seconds=shift)
    entry = order.start + timedelta(seconds=40)
    with DigestRelay(path) as q:
        enable(q, "brief")
        verify(q.publish(order, order.start))
        ticket = required(q.handoff(order, "email", order.start + timedelta(seconds=2)))
        verify(q.observe(round_trip(ticket), order.start + timedelta(seconds=11)))
    with DigestRelay(path) as q:
        verify(q.receive(ticket, dsn(ticket, entry), seen))
        cutoff = Period.SECOND.end - timedelta(seconds=1)
        known = q.receipts(order, known_by=cutoff)
        verify(known == (None, 40 if shift < 0 else None))
        verify(q.receipts(order) == (None, 40))
        result = dict(shift=shift, delivered=entry.isoformat(), observed=seen.isoformat())
        for period in (Period.SECOND, Period.WEEK):
            at = max(period.end, seen)
            review = q.prepare(period, "email", at)
            if not review:
                raise ValueError("未准备核对")
            digest = q.hand_report(review, at)
            if not digest:
                raise ValueError("未收到摘要")
            verify(digest.confirmed + digest.accepted == 1)
            result[period.frequency] = digest.confirmed
        return result


def digest_contender(path, barrier):
    with DigestRelay(path) as q:
        view = q.prepare(Period.FIRST, "email", Period.FIRST.end)
        if not view:
            raise ValueError("both must prepare before attempting a local handoff")
        barrier.wait(timeout=20)
        item = q.hand_report(view, Period.FIRST.end)
        os._exit(63 if item else 64)


def report() -> dict:
    with TemporaryDirectory() as folder:
        path = Path(folder)
        brief = ordinary(path / "simple", "brief")
        full = ordinary(path / "full", "detail")
        for k, channels in brief.items():
            verify(channels["phone"] == full[k]["phone"])
        return {
            "periods": {
                p.value: {
                    "label": p.title,
                    "cutoff": p.end.isoformat(),
                    "phone": brief[p.value]["phone"],
                    "brief": brief[p.value]["email"],
                    "detail": full[p.value]["email"],
                }
                for p in Period
            },
            "late": [late(path / str(w), w) for w in (-1, 0, 1)],
            "externalRequests": 0,
            "spentFen": 0,
        }


if __name__ == "__main__":
    print(json.dumps(report(), indent=2, ensure_ascii=False))
