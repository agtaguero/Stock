"""The same final-turn keys in separate libraries, recovered from real WAL transactions."""

import json

from tests.performance.p2_recovery import TARGET, render


def test_real_process_exit_across_synthetic_month_boundary():
    text = render()
    assert text.encode() == TARGET.read_bytes()
    data = json.loads(text)
    assert data["externalRequests"] == data["realSpentFen"] == data["orders"] == 0
    assert data["sameAsCleanReopen"] and not data["localFallback"]
    assert set(data["chatCases"]) == {"deepseek", "qwen"}
    values = data["syntheticFinalTurns"]
    assert set(values) == {"reserved", "sent", "partial", "settled"}
    for phase, stats in values.items():
        sent = phase in ("sent", "partial")
        billed = phase in ("settled", "partial")
        assert stats["atOpen"] == {
            "reserved": 400 if phase == "reserved" else 0,
            "sent": 400 if sent else 0,
        }
        assert stats["awaitingReconciliation"] == {
            "held": 400 if sent else 0,
            "requests": 3 if sent else 0,
        }
        expected = "settled" if billed else "unknown" if sent else "released"
        assert stats["states"] == {p: expected for p in ("openai", "deepseek", "qwen")}
        assert stats["resendRejected"] == 3 and stats["januarySettled"] == 0
        assert stats["januaryAvailable"] + stats["januaryHeld"] == 15000
        assert stats["pending"] == (3 if phase == "sent" else 0)
        assert stats["januaryHeld"] == (400 if phase == "sent" else 0)
        assert stats["decemberSettled"] == (240 if billed else 0)
        assert stats["duplicateReceiptsIgnored"] == (3 if billed else 0)
