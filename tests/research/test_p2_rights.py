import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest

from services.research.p2_rights import Action, Attempt, Item, Rights, Selection, Source, Usage
from tests.performance.p2_rights import OUTPUT, at, enable, report


def test_independent_105_purpose_decisions_and_all_phase_totals():
    data = report()
    assert data == json.loads(OUTPUT.read_text(encoding="utf-8"))
    assert data["counts"] == dict(
        grants=4, allowed=35, refused=70, held=4, cancelled=0, purged=0, queued=0
    )
    cases = data["cases"]
    assert set(cases) == {
        "text",
        "daily",
        "tool-text",
        "mixed-summary",
        "quote-factor",
        "synthetic-recheck",
        "synthetic-metrics",
    }
    for item, row in cases.items():
        local_only = item not in ("synthetic-recheck", "synthetic-metrics")
        assert row["local"]["display"]
        for source, keys in row.items():
            assert set(keys) == (
                {"display", "calculate", "save", "export", "cache", "adopt"}
                if source == "local"
                else {"send", "followup", "summary"}
            )
            assert all(v is (k == "display" or not local_only) for k, v in keys.items())
    for k, result in data["lifecycle"].items():
        assert (
            Usage(**result)
            == {
                "before": Usage(4, 4, 2, 2, 0, 0, 0),
                "expired": Usage(3, 1, 1, 2, 0, 3, 1),
                "revoked": Usage(2, 0, 0, 3, 0, 3, 2),
                "restored": Usage(0, 0, 0, 2, 0, 4, 2),
            }[k]
        )


def test_expire_regrant_and_rollback_do_not_recreate_queued_use(tmp_path):
    task = Selection(Item.RECHECK, Action.AGAIN, "qwen")
    with Rights(tmp_path) as q:
        assert not q.prepare(task, at())
        enable(q)
        assert not q.activate(Source.COST, at(), at(200))
        old = q.prepare(task, at())
        assert old and q.prepare(task, at()) == old
        assert not q.commit(Attempt("unrelated"), at(9))
    with Rights(tmp_path) as q:
        assert not q.commit(old, at(10))
        with pytest.raises(ValueError):
            q.commit(old, at(9))
        assert q.activate(Source.COST, at(11), at(200))
        fresh = q.prepare(task, at(11))
        assert fresh and fresh != old
        assert not q.commit(old, at(11))
        assert q.commit(fresh, at(11))
        assert not q.commit(fresh, at(11))
        assert not q.prepare(task, at(11))
        assert q.report(at(11)) == Usage(4, 0, 0, 1, 1, 1, 0)


@pytest.mark.parametrize(
    "form", [Action.SEND, Action.AGAIN, Action.SUMMARY, Action.SAVE, Action.EXPORT, Action.CACHE]
)
def test_dependency_revoke_and_restore_cannot_revive_a_deferred_use(tmp_path, form):
    path = tmp_path / "copy"
    path.mkdir()
    cloud = "deepseek" if form in (Action.SEND, Action.AGAIN, Action.SUMMARY) else None
    with Rights(tmp_path) as q:
        enable(q)
        t = q.prepare(Selection(Item.RECHECK, form, cloud), at())
        s = q.prepare(Selection(Item.METRICS, form, cloud), at())
        assert t and s
        q.restore(path)
        assert q.revoke(Source.COST, at(3))
        assert not q.revoke(Source.COST, at(3))
        assert q.activate(Source.COST, at(3), at(20))
        assert not q.commit(t, at(3))
        assert q.commit(s, at(3))
        assert q.report(at(3)).cancelled == 1
        assert not q._db.execute("PRAGMA foreign_key_check").fetchall()
    with Rights(path) as other:
        assert not other.commit(t, at(2))
        assert not other.commit(s, at(2))
        assert other.report(at(2)) == Usage(0, 0, 0, 0, 0, 2, 0)


def test_read_policy_rechecked_at_the_last_step_and_no_arbitrary_strings_saved(tmp_path):
    with Rights(tmp_path) as q:
        enable(q)
        with pytest.raises(ValueError):
            Selection(Item.DAILY, Action.VIEW, "openai")
        with pytest.raises(ValueError):
            Selection(Item.DAILY, Action.AGAIN)
        test = json.loads('"TAINTED_SOURCE_BODY"')
        with pytest.raises(ValueError) as err:
            q.activate(test, at(), at(1))
        assert test not in str(err.value)
        t = q.prepare(Selection(Item.RECHECK, Action.EXPORT), at())
        assert t
        # A stale or incomplete entry must not become a less restrictive plan.
        with q._db:
            q._db.execute("DELETE FROM parents WHERE source=?", (Source.COST,))
        assert not q.commit(t, at(1))
        assert q.report(at(1)).cancelled == 1
        assert test not in repr(q.report(at(2)))
        assert test not in "\n".join(q._db.iterdump())


def test_two_live_controllers_one_committed_use_then_no_retained_references(tmp_path):
    with Rights(tmp_path) as q:
        enable(q)
        t = q.prepare(Selection(Item.RECHECK, Action.CACHE), at())
        assert t
    barrier = Barrier(2)

    def race(_):
        with Rights(tmp_path) as r:
            barrier.wait(timeout=5)
            return r.commit(t, at(2))

    with ThreadPoolExecutor(max_workers=2) as workers:
        assert sum(workers.map(race, range(2))) == 1
    with Rights(tmp_path) as q:
        assert q.report(at(3)) == Usage(4, 0, 1, 1, 0, 0, 0)
        assert q.report(at(20)) == Usage(0, 0, 0, 1, 0, 0, 1)
        assert not q._db.execute("SELECT * FROM parents").fetchall()
        assert not q._db.execute("SELECT * FROM tasks").fetchall()
