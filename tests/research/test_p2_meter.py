import json
from itertools import product
from typing import Any

import pytest

from packages.contracts.pilot_research import CloudProvider
from services.research.p2_meter import MAX_FILE, Counts, inspect_usage, review
from tests.performance.cloud_meter import DATA, examples, vectors


def test_saved_vectors_still_match_and_successes_are_not_substituted():
    assert json.loads(DATA.read_bytes()) == vectors()
    assert review("openai", examples("openai")[0]) == Counts(
        8200, 170, 8370, 2048, 5120, 1032, 3072, 2048, None, 73, None
    )
    assert review("deepseek", examples("deepseek")[0]) == Counts(
        5300, 420, 5720, 4096, None, None, None, None, 1204, 173, 12
    )
    assert review("qwen", examples("qwen")[0]) == Counts(
        6250, 125, 6375, 2048, 3072, 1130, None, None, None, None, None
    )


@pytest.mark.parametrize("provider", ["openai", "deepseek", "qwen"])
def test_check_totals_before_comparing_categories(provider: CloudProvider):
    example = examples(provider)[0]
    assert review(provider, {**example, "total_tokens": 1}) == "total"
    assert review(provider, examples(provider)[2]) == "cache"
    result = review(provider, examples(provider)[1])
    assert isinstance(result, Counts)
    assert result.ordinary is None and result.write is None and result.read
    text = json.dumps(example)
    assert inspect_usage(provider, b"\xef\xbb\xbf" + text.encode().ljust(MAX_FILE - 3)) == review(
        provider, example
    )
    assert inspect_usage(provider, text.encode().ljust(MAX_FILE + 1)) == "format"
    assert inspect_usage(
        provider, json.dumps(example, sort_keys=True, indent=2).encode()
    ) == review(provider, example)
    for key in example:
        assert review(provider, {**example, key: None}) == "format"
    for other in ("openai", "deepseek", "qwen"):
        if other != provider:
            assert review(provider, examples(other)[0]) == "format"


def test_no_reclassification_or_missing_zero():
    assert review("openai", examples("openai")[3]) == Counts(
        8200, 170, 8370, 0, 0, 8200, None, None, None, None, None
    )
    assert review("qwen", examples("qwen")[3]) == Counts(
        6250, 125, 6375, None, None, None, None, None, None, None, None
    )
    assert review("qwen", examples("qwen")[4]) == Counts(
        6250, 125, 6375, 0, 0, 6250, None, None, None, None, None
    )
    assert review("deepseek", examples("deepseek")[3]) == "cache"
    assert review("deepseek", examples("deepseek")[4]) == "output"
    assert review("openai", examples("openai")[5]) == "output"
    assert review("openai", examples("openai")[6]) == "format"
    assert review("openai", examples("openai")[7]) == "format"
    assert review("deepseek", examples("deepseek")[5]) == "format"


@pytest.mark.parametrize(
    "value",
    [
        "-0",
        "1.0",
        "1e0",
        "True",
        "true",
        "null",
        "[]",
        "[1]",
        "{}",
        "NaN",
        "Infinity",
        "-Infinity",
        "01",
        "1000000001",
        '"1"',
        '"x"',
        '1, "total_tokens":1',
    ],
)
def test_reject_noncanonical_and_noninteger(value: str):
    payload = '{"prompt_tokens":1,"completion_tokens":0,"total_tokens":' + value + "}"
    assert inspect_usage("qwen", payload.encode()) == "format"


def test_duplicate_alias_contradictory_extra_and_deep_inputs_are_rejected():
    blob = b'{"prompt_tokens":1,"completion_tokens":0,"total_tokens":1}'
    assert inspect_usage("qwen", blob) == Counts(
        1, 0, 1, None, None, None, None, None, None, None, None
    )
    assert inspect_usage("qwen", blob.replace(b":1", b":1000000000")) == Counts(
        10**9, 0, 10**9, None, None, None, None, None, None, None, None
    )
    unknown: Any = "other"
    assert inspect_usage(unknown, blob) == "format"
    for variant in (
        blob.replace(b"prompt", rb"\u0070rompt"),
        blob + b"\0",
        b"\xff",
        b"",
        b"[" * 1900 + b"]" * 1900,
        blob[:-1] + b',"prompt_tokens_details":{"cached_tokens":1,"cached_tokens":1}}',
        blob[:-1] + b',"prompt_tokens_details":{}}',
        b'{"usage":' + blob + b"}",
    ):
        assert inspect_usage("qwen", variant) == "format"


def test_every_small_integer_combination_independent_of_field_order():
    for n, a, b in product(range(13), repeat=3):
        partials = dict(prompt_tokens=n, completion_tokens=0, total_tokens=n)
        qwen = review(
            "qwen",
            dict(
                **partials,
                prompt_tokens_details=dict(cached_tokens=a, cache_creation_input_tokens=b),
            ),
        )
        deep = review(
            "deepseek", dict(**partials, prompt_cache_hit_tokens=a, prompt_cache_miss_tokens=b)
        )
        gpt = review(
            "openai",
            dict(
                input_tokens=n,
                output_tokens=0,
                total_tokens=n,
                input_tokens_details=dict(cache_write_tokens=b, cached_tokens=a),
            ),
        )
        expected = (
            Counts(n, 0, n, a, b, n - a - b, None, None, None, None, None)
            if a + b <= n
            else "cache"
        )
        assert qwen == gpt == expected
        assert deep == (
            Counts(n, 0, n, a, None, None, None, None, b, None, None) if a + b == n else "cache"
        )
        for s, longer in product(range(3), repeat=2):
            split = review(
                "openai",
                dict(
                    input_tokens=n,
                    output_tokens=0,
                    total_tokens=n,
                    input_tokens_details=dict(
                        cache_write_tokens_details=dict(ttl_12h_tokens=longer, ttl_30m_tokens=s),
                        cached_tokens=a,
                        cache_write_tokens=b,
                    ),
                ),
            )
            assert split == (
                Counts(n, 0, n, a, b, n - a - b, s, longer, None, None, None)
                if a + b <= n and s + longer == b
                else "cache"
            )
