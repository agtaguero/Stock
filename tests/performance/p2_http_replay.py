"""Run the installed HTTP library against a mandatory in-memory transport.
No proxy settings, credentials, client secrets, model server or actual DNS.
"""

import argparse
import json
from collections.abc import Iterator
from dataclasses import asdict, replace
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx

from packages.contracts.pilot_research import CloudProvider
from services.research import p2_http_replay as adapter
from services.research.model_protocol import MAX_BYTES
from services.research.p2_reconcile import Review
from services.research.p2_reservations import PROVIDERS
from services.research.pilot_protocol import Stage
from services.research.policy import Quota
from tests.performance.p2_reconcile import STAGES, control, reading, reply
from tests.performance.p2_routing import alter, consent

OUT = Path(__file__).resolve().parents[2] / "docs/evidence/p2/cloud-http.json"
STATUS = {
    "other-success": (202, "http"),
    "redirect": (307, "redirect"),
    "login": (401, "access"),
    "payment": (402, "payment"),
    "scope": (403, "access"),
    "timeout": (408, "timeout"),
    "limited": (429, "limited"),
    "server": (503, "service"),
    "gateway": (504, "timeout"),
}
BODIES = {
    "media": "media",
    "encoding": "encoding",
    "twice": "headers",
    "declared": "oversize",
    "long": "length",
    "short": "length",
    "overflow": "oversize",
    "broken": "broken",
    "lost-header": "broken",
    "lost-end": "timeout",
    "cut": "protocol",
    "partial-timeout": "timeout",
}
BLOCKS = ("disabled", "no-send", "short", "weekly")
STOPS = ("revoked", "stopped")
GOOD = ("whole", "bytes", "pieces")
CASES = (*GOOD, *STATUS, *BODIES, *STOPS)
DEST = "https://closed-replay.invalid"
BODY_TYPE = ("Content-Type", 'Text/Event-Stream; Charset="UTF-8"')


def require(predicate: bool):
    if not predicate:
        raise ValueError("云端离线交接的数量或状态未通过核对")


class Body(httpx.SyncByteStream):
    def __init__(self, wire: bytes, case: str, review: Review, provider: CloudProvider, when: int):
        self.wire, self.case = wire, case
        self.review, self.provider, self.when = review, provider, when
        self.closed = self.read = False

    def __iter__(self) -> Iterator[bytes]:
        self.read = True
        case, data = self.case, self.wire
        if case in {"broken", "partial-timeout"}:
            yield data[:21]
            if case == "broken":
                raise httpx.ReadError("test-private")
            raise httpx.ReadTimeout("test-private")
        if case == "overflow":
            yield data
            yield b"x" * (MAX_BYTES + 1 - len(data))
        elif case == "cut":
            yield data[:21]
        elif case == "lost-end":
            yield data
            raise httpx.ReadTimeout("test-private")
        elif case in STOPS:
            yield data[:27]
            self.review.stop(self.when, self.provider if case == "revoked" else None)
            yield data[27:]
        else:
            n = {"whole": len(data), "bytes": 1}.get(case, 17)
            for i in range(0, len(data), n):
                yield data[i : i + n]

    def close(self) -> None:
        self.closed = True


def raw(response: httpx.Response) -> Iterator[bytes]:
    try:
        yield from response.iter_raw()
    except httpx.TimeoutException:
        raise TimeoutError() from None
    except httpx.RequestError:
        raise OSError() from None


def exchange(
    review: Review, turn: adapter.Turn, stage: Stage, case: str, when: int
) -> adapter.Result:
    provider = turn.ticket.scope.provider
    data = reply(provider, stage)
    body = Body(data, case, review, provider, when)
    attempts = 0

    def receiver(req: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        require(req.method == "POST" and req.url == DEST + turn.path and req.content == turn.body)
        require(
            req.headers.get("accept") == "text/event-stream"
            and req.headers.get("content-type") == "application/json"
        )
        require(
            all(
                h not in req.headers
                for h in ("cookie", "authorization", "proxy-authorization", "x-api-key")
            )
        )
        if case == "lost-header":
            raise httpx.ConnectError("test-private")
        headers = [BODY_TYPE, ("X-Test-Note", "test-private")]
        status = STATUS[case][0] if case in STATUS else 200
        if case == "redirect":
            headers.append(("Location", DEST + "/test-private"))
        if case in ("limited", "server"):
            headers.append(("Retry-After", "17"))
        if case == "twice":
            headers.append(BODY_TYPE)
        if case == "media":
            headers[0] = ("Content-Type", "application/json")
        if case == "encoding":
            headers.append(("Content-Encoding", "gzip"))
        if case in ("bytes", "pieces"):
            headers.append(("Transfer-Encoding", "chunked"))
        elif case not in ("overflow", "cut", "broken", "partial-timeout"):
            size = {"long": len(data) - 1, "short": len(data) + 1, "declared": MAX_BYTES + 1}.get(
                case, len(data)
            )
            headers.append(("Content-Length", str(size)))
        return httpx.Response(status, headers=headers, stream=body)

    with httpx.Client(
        transport=httpx.MockTransport(receiver),
        trust_env=False,
        follow_redirects=False,
        headers={
            "Accept": "text/event-stream",
            "Content-Type": "application/json",
            "Accept-Encoding": "identity",
        },
    ) as client:
        try:
            with client.stream("POST", DEST + turn.path, content=turn.body) as response:
                answer = adapter.receive(
                    review,
                    turn.ticket,
                    when,
                    response.status_code,
                    response.headers.raw,
                    raw(response),
                )
        except httpx.TimeoutException:
            answer = adapter.interrupted(review, turn.ticket, when, timeout=True)
        except httpx.RequestError:
            answer = adapter.interrupted(review, turn.ticket, when, timeout=False)
    require(attempts == 1)
    require(case == "lost-header" or body.closed)
    require("test-private" not in repr(answer))
    if case in STATUS or case in ("declared", "media", "encoding", "twice"):
        require(not body.read)
    return answer


def blocked(folder: Path, provider: CloudProvider, case: str) -> bool:
    c = control(provider)
    if case == "no-send":
        c = replace(c, profile=consent(c.profile, send=False))
    elif case in ("short", "weekly"):
        c = replace(c, profile=alter(c.profile, **{case: Quota(10, 8, 1)}))
    with Review(folder) as review:
        if case == "disabled":
            review.stop(99)
        require(adapter.issue(review, provider, "tool", c, 100) is None)
        return review.state(provider, 100).calls == 0


def exercise(folder: Path, p: CloudProvider, stage: Stage, case: str, order: str) -> dict:
    """Break the selected turn; use the same reference for all duplicates."""
    permit = control(p)
    early = order == "first"
    billed = order != "late"
    initial = int(stage == "verdict")
    with Review(folder) as review:
        if initial:
            first = adapter.issue(review, p, "tool", permit, 100)
            if first is None:
                raise AssertionError("missing first")
            require(exchange(review, first, "tool", "pieces", 101).acknowledgement == "recorded")
            require(review.meter(reading(first.ticket), 101) == "recorded")
            require(review.apply(p, "tool", permit, 102))
        turn = adapter.issue(review, p, stage, permit, 104)
        if turn is None:
            raise AssertionError("missing exchange")
        require(adapter.issue(review, p, stage, permit, 104) is None)
        t = turn.ticket
        if early:
            require(review.meter(reading(t), 105) == "recorded")
            require(not review.apply(p, stage, permit, 105))
        result = exchange(review, turn, stage, case, 106)
        expected = STATUS[case][1] if case in STATUS else BODIES.get(case, "complete")
        require(result.outcome == expected)
        require(result.wait_seconds == (17 if case in ("server", "limited") else None))
        require(result.acknowledgement == ("recorded" if case in (*GOOD, *STOPS) else "incomplete"))
        if not early:
            require(not review.apply(p, stage, permit, 106))
        if order == "second":
            require(review.meter(reading(t), 106) == "recorded")
        pending = review.state(p, 106)
        require(pending.calls == 1 + initial and pending.meters == initial + int(billed))
        require(pending.held == (0 if billed else 2))
    with Review(folder) as review:
        review.recover(107)
        restart = review.state(p, 107)
        require(restart.held == pending.held and restart.slots == int(not billed))
        require(review.meter(reading(t), 108) == ("duplicate" if billed else "recorded"))
        require(review.meter(reading(t), 108) == "duplicate")
        applied = review.apply(p, stage, permit, 109)
        require(applied == (case in GOOD and billed))
        require(not review.apply(p, stage, permit, 109))
        require(adapter.issue(review, p, stage, permit, 109) is None)
        if stage == "tool" and not applied:
            require(adapter.issue(review, p, "verdict", permit, 109) is None)
        final = review.state(p, 109)
        require(
            final.slots == 0
            and final.held == 0
            and final.meters == 1 + initial
            and final.calls == 1 + initial
        )
        require(final.weekly == 1 + 2 * initial and final.short == final.weekly)
        require(final.usable == (bool(initial) and applied))
        require(final.tools == int(bool(initial) or applied))
        require(final.conclusions == int(final.usable))
        return dict(
            case=case,
            **asdict(result),
            held=restart.held,
            applied=applied,
            calls=final.calls,
            settled=final.weekly,
            usable=final.usable,
            closed=final.closed,
            order=order,
            stage=stage,
            atTakeover=dict(
                meters=restart.meters,
                held=restart.held,
                slots=restart.slots,
                weekly=restart.weekly,
                streams=restart.streams,
            ),
            after=dict(
                meters=final.meters,
                held=final.held,
                slots=final.slots,
                weekly=final.weekly,
                streams=final.streams,
            ),
            accepted=final.tools + final.conclusions,
        )


def report() -> dict:
    rows = []
    timelines = []
    with TemporaryDirectory() as d:
        serial = 0

        def folder():
            nonlocal serial
            serial += 1
            out = Path(d) / str(serial)
            out.mkdir()
            return out

        refused = sum(blocked(folder(), p, c) for p in PROVIDERS for c in BLOCKS)
        require(refused == len(PROVIDERS) * len(BLOCKS))
        for case in CASES:
            runs = [
                exercise(folder(), p, stage, case, order)
                for p in PROVIDERS
                for stage in STAGES
                for order in ("first", "second", "late")
            ]

            def key(r):
                return (r["outcome"], r["acknowledgement"], r["wait_seconds"])

            require(all(key(r) == key(runs[0]) for r in runs))
            # Every service must reproduce the same transition. Only store the
            # six distinct choices (two steps x three meter timings) once.
            require(runs[:6] == runs[6:12] == runs[12:])
            timeline = [
                {
                    k: r[k]
                    for k in (
                        "stage",
                        "order",
                        "atTakeover",
                        "after",
                        "accepted",
                        "applied",
                        "usable",
                        "closed",
                    )
                }
                for r in runs[:6]
            ]
            if timeline not in timelines:
                timelines.append(timeline)
            rows.append(
                dict(
                    timeline=timelines.index(timeline),
                    case=case,
                    runs=len(runs),
                    outcome=runs[0]["outcome"],
                    ack=runs[0]["acknowledgement"],
                    waitSeconds=runs[0]["wait_seconds"],
                    closed=sorted({r["closed"] or "open" for r in runs}),
                    **{
                        k: sum(r[k] for r in runs)
                        for k in ("calls", "settled", "held", "applied", "usable")
                    },
                )
            )
    return {
        "providers": list(PROVIDERS),
        "blockedBeforeSend": refused,
        "rows": rows,
        "timelines": timelines,
        "fixtures": True,
    }


def render() -> str:
    return json.dumps(report(), ensure_ascii=False, indent=2, allow_nan=False) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    options = parser.parse_args()
    result = render()
    if options.write:
        OUT.write_text(result, encoding="utf-8")
    else:
        require(OUT.read_text(encoding="utf-8") == result)
    data = json.loads(result)
    print("HTTP replay", data["blockedBeforeSend"], sum(x["runs"] for x in data["rows"]))
