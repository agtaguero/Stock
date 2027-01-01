import json
from base64 import b64decode
from email import policy
from email.parser import BytesParser
from itertools import permutations

import pytest

from services.following.p2_device import Arrival, Device
from services.following.p2_order_events import Update
from tests.performance.inbox_order import OUT, render

IDs = ("B1-P1", "B1-O1", "B1-F2", "B1-C1", "B1-C1-R2")
ENDS = dict(zip(IDs, (0, 960, 1500, 1560, 5160), strict=True))


def test_byte_stable_closed_eml_headers_thread_privacy_and_phone_copy():
    data = render()
    assert data == OUT.read_text(encoding="utf-8")
    examples = json.loads(data)["examples"]
    assert tuple(examples) == IDs
    refs = {}
    for key, item in examples.items():
        wire = b64decode(item["mail"], validate=True)
        mail = BytesParser(policy=policy.default).parsebytes(wire)
        assert wire.endswith(b"\r\n") and b"\n" not in wire.replace(b"\r\n", b"")
        assert not mail.defects and mail.get_content_type() == "text/plain"
        assert not mail.is_multipart() and not list(mail.iter_attachments())
        assert mail["From"] == "simulator@stock.invalid" and mail["To"] == "test-box@stock.invalid"
        assert mail["Subject"] == item["title"] and "模拟" in mail["Subject"]
        assert mail.get_content().strip().replace("\r\n", "\n") == item["text"]
        assert not mail["Cc"] and not mail["Bcc"] and not mail["Reply-To"]
        refs[key] = str(mail["Message-ID"])
        assert refs[key].endswith("@stock.invalid>")
        if key == "B1-C1-R2":
            assert mail["In-Reply-To"] == refs["B1-C1"] == mail["References"]
        else:
            assert not mail["In-Reply-To"] and not mail["References"]
        for copy in (item["text"], item["phone"]):
            assert key in copy
            assert not any(
                b in copy
                for b in (
                    "http:",
                    "https:",
                    "mailto:",
                    "1400",
                    "1,400",
                    "700",
                    "300 股",
                    "400 股",
                    "持仓",
                    "20.50",
                    "20.44",
                    "股数",
                    "金额",
                    "¥",
                )
            )
    assert len(set(refs.values())) == 5


def oracle(case, ch):
    # Independent deadlines and observed times, without deriving them from
    # any production date or the provider parser.
    phone = ch == "phone"
    times = [-50, 10, 973, 1510, 1570] if phone else [-20, 40, 1003, 1540, 1600]
    if case == "delayed" or (case == "resubscribe" and not phone):
        times[1:3] = [1580, 1630] if phone else [1620, 1640]
    if case == "simultaneous":
        times[1:3] = [times[-1]] * 2
    proofs = [n + (2 if phone else 1) for n in times]
    if case == "lateProof":
        if phone:
            proofs[1] = 100
        else:
            proofs[3] = 1561
    if not phone and case in ("lateProof", "resubscribe"):
        times.pop()
        proofs.pop()
    return list(zip(IDs, times, proofs, strict=False))


def test_independent_second_by_second_and_duplicates():
    paths = json.loads(OUT.read_text(encoding="utf-8"))["scenarios"]
    assert tuple(paths) == ("normal", "delayed", "simultaneous", "lateProof", "resubscribe")
    checked = total = orders = 0
    for case, channels in paths.items():
        for ch in ("phone", "email"):
            data = channels[ch]
            facts = oracle(case, ch)
            total += len(facts)
            assert data["arrivals"] == [dict(item=k, got=r, known=p) for k, r, p in facts]
            stop = 1550 if ch == "email" and case == "resubscribe" else None
            assert data["stop"] == stop
            messages = tuple(Arrival(Update(k), ch, r, p) for k, r, p in facts)
            device = Device(ch, messages, withdrawn=stop)
            for mixed in permutations(messages):
                replay = Device(ch, mixed + mixed, withdrawn=stop)
                for cut in (1549, 1550, 1560, 1570, 1580, 1600, 1641, 5160):
                    for side in ("sender", "recipient"):
                        assert replay.at(cut, side) == device.at(cut, side)
                orders += 1
            for side in ("sender", "recipient"):
                changes = []
                for n in range(-60, 5161):
                    seen = [
                        (k, r, p if p <= n else None)
                        for k, r, p in facts
                        if (p if side == "sender" else r) <= n
                    ]
                    state = "empty"
                    current = None
                    if stop and stop <= n:
                        state = "withdrawn"
                    elif seen:
                        last = seen[-1][0]
                        if n >= ENDS[last]:
                            state = "expired"
                        else:
                            state = "current"
                            current = last
                    view = device.at(n, side)
                    assert [(x.item.value, x.received, x.observed) for x in view.seen] == seen
                    assert (view.state, view.current) == (state, current)
                    key, got, observed = facts[1]
                    assert key == "B1-O1" and view.eligible_order == (got < 960 and observed <= n)
                    expected = dict(
                        state=state,
                        current=current,
                        visible=len(seen),
                        proven=sum(p is not None for _, _, p in seen),
                        origin=view.eligible_order,
                    )
                    if not changes or changes[-1]["view"] != expected:
                        changes.append(dict(second=n, view=expected))
                    checked += 1
                assert changes == data["tracks"][side]
    assert (checked, total, orders) == (104420, 48, 1008)


def test_orphans_wrong_routes_and_mixed_versions_are_never_ready():
    parent = Arrival(Update.CANCELLED, "email", 1540, 1561)
    late = Arrival(Update.CORRECTION, "email", 1600, 1601)
    old = Arrival(Update.ORDER, "email", 40, 41)
    for items in ((late,), (late, old, parent)):
        result = Device("email", items).at(1660, "recipient")
        assert not result.current and result.state == "unverified"
    with pytest.raises(ValueError):
        Device("phone", (late,))
    with pytest.raises(ValueError):
        Device("email", (old, Arrival(Update.ORDER, "email", 40, 42)))
    with pytest.raises(ValueError):
        Device("email", (old,) * 65)
    with pytest.raises(ValueError):
        Device("email", (old,), withdrawn=1.0)
    with pytest.raises(ValueError):
        Device("email", (old,)).at(1, "bad")
    with pytest.raises(ValueError):
        Device("email", (old,)).at(0.0, "sender")
    for args in [
        (Update.REFUSED, "email", 10, 11),
        (Update.ORDER, "phone", True, 11),
        (Update.ORDER, "phone", -1, 10),
        (Update.ORDER, "email", 40, 39),
        (Update.CANCELLED, "email", 1499, 1500),
        (Update.ORDER, "mail", 40, 41),
        ("B1-O1", "email", 10, 12),
    ]:
        with pytest.raises(ValueError):
            Arrival(*args)
