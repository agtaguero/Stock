"""No installed app required to check the memory series accounting."""

import pytest

from .http_mix import Record
from .statement_memory import BYTES, COUNTERS, REST, analyze


def series(n=40, source="income", payload="object"):
    counters = {name: 40 for name in COUNTERS}
    counters.update(pssKiB=200, mainBuffersKiB=0)
    rows: list[Record] = [
        dict(
            kind="setup", bytes=BYTES[source], rows=4000, fields=5, format=source, step=20, jobs=n
        ),
        dict(kind="before", index=0, elapsed_ms=0, **counters),
    ]
    for i in range(20, n + 1, 20):
        counters["pssKiB"] = 300 + i
        rows.append(
            dict(
                kind="batch",
                index=i,
                elapsed_ms=i * 120,
                times=[100000] * 20,
                payload=payload,
                **counters,
            )
        )
    for s in REST[n]:
        counters["pssKiB"] = 4000 - s
        rows.append(dict(kind="rest", index=s, elapsed_ms=n * 120 + s * 1000, **counters))
    rows.append(
        dict(
            kind="complete",
            checkedRows=n * 4000,
            checkedFields=n * 20000,
            editions=0,
            payload=payload,
            jobs=n,
        )
    )
    return rows


@pytest.mark.parametrize(
    "n,source,payload", [(40, "income", "object"), (1200, "disclosures", "string")]
)
def test_peak_is_sampled_during_checks_and_each_idle_sample_is_separate(n, source, payload):
    rows = series(n, source, payload)
    rows[2]["times"][-1] = 430000
    quality = analyze(rows)
    assert quality["times_ms"] == dict(n=n, low=100, median=100, p95=100, high=430)
    assert quality["pairs"] == n and quality["elapsed_ms"] == 120 * n
    assert quality["idle_ms"] == [s * 1000 for s in REST[n]]
    assert quality["pssKiB"]["initial"] == 200
    assert quality["pssKiB"]["high"] == 300 + n
    assert quality["pssKiB"]["peak_at"] == n
    assert quality["pssKiB"]["post"] == [4000 - s for s in REST[n]]
    assert quality["mainBuffersKiB"]["low"] == 0
    assert quality["payload"] == payload and quality["format"] == source


@pytest.mark.parametrize(
    "index,changes",
    [
        (0, dict(bytes=350376)),
        (0, dict(step=10)),
        (1, dict(index=False)),
        (2, dict(index=40)),
        (2, dict(times=[100000] * 19)),
        (2, dict(times=[150000] * 20)),
        (2, dict(times=[True] * 20)),
        (2, dict(pssKiB=39)),
        (2, dict(mainKiB=None)),
        (2, dict(payload="string")),
        (3, dict(elapsed_ms=2300)),
        (-3, dict(elapsed_ms=5500)),
        (-2, dict(index=5)),
        (-1, dict(editions=1)),
        (-1, dict(checkedFields=799999)),
    ],
)
def test_incomplete_runs_and_inconsistent_samples_are_rejected(index, changes):
    rows = series()
    rows[index].update(changes)
    with pytest.raises(ValueError):
        analyze(rows)


def test_truncated_files_do_not_count_as_completed():
    for rows in ([], series()[:-1], series(1200)[:7]):
        with pytest.raises(ValueError):
            analyze(rows)
