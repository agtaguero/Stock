"""Shared invented inputs for the independent TypeScript and Python readers."""

import json
from dataclasses import asdict
from pathlib import Path
from typing import get_args

from packages.contracts.pilot_research import CloudProvider
from services.research.p2_meter import Counts, inspect_usage

DATA = Path(__file__).with_name("fixtures") / "cloud-meter.json"


def examples(provider: CloudProvider) -> list[dict]:
    if provider == "openai":
        base = dict(input_tokens=8200, output_tokens=170, total_tokens=8370)
        details = dict(
            cached_tokens=2048,
            cache_write_tokens=5120,
            cache_write_tokens_details=dict(ttl_30m_tokens=3072, ttl_12h_tokens=2048),
        )
        return [
            dict(
                **base,
                input_tokens_details=details,
                output_tokens_details=dict(reasoning_tokens=73),
            ),
            dict(**base, input_tokens_details=dict(cached_tokens=2048)),
            dict(**base, input_tokens_details={**details, "cache_write_tokens": 5121}),
            dict(**base, input_tokens_details=dict(cache_write_tokens=0, cached_tokens=0)),
            dict(**base, input_tokens_details=dict(cache_write_tokens=13)),
            dict(**base, output_tokens_details=dict(reasoning_tokens=171)),
            dict(
                **base,
                input_tokens_details=dict(
                    cache_write_tokens=4, cache_write_tokens_details=dict(ttl_30m_tokens=4)
                ),
            ),
            dict(
                **base,
                input_tokens_details=dict(
                    cache_write_tokens_details=dict(ttl_30m_tokens=0, ttl_12h_tokens=0)
                ),
            ),
        ]
    if provider == "deepseek":
        base = dict(
            prompt_tokens=5300,
            completion_tokens=420,
            total_tokens=5720,
            prompt_cache_hit_tokens=4096,
            prompt_cache_miss_tokens=1204,
        )
        return [
            dict(
                **base,
                prompt_tokens_details=dict(cached_tokens=4096),
                completion_tokens_details=dict(reasoning_tokens=173, safety_tokens=12),
            ),
            base,
            dict(**base, prompt_tokens_details=dict(cached_tokens=4095)),
            {**base, "prompt_cache_miss_tokens": 1203},
            dict(**base, completion_tokens_details=dict(safety_tokens=421)),
            dict(**base, prompt_tokens_details=dict(cached_tokens=None)),
            dict(**base, completion_tokens_details=dict(safety_tokens=0, reasoning_tokens=0)),
        ]
    base = dict(prompt_tokens=6250, completion_tokens=125, total_tokens=6375)
    return [
        dict(
            **base, prompt_tokens_details=dict(cached_tokens=2048, cache_creation_input_tokens=3072)
        ),
        dict(**base, prompt_tokens_details=dict(cached_tokens=2048)),
        dict(
            **base, prompt_tokens_details=dict(cached_tokens=2048, cache_creation_input_tokens=4203)
        ),
        base,
        dict(**base, prompt_tokens_details=dict(cached_tokens=0, cache_creation_input_tokens=0)),
        dict(**base, completion_tokens_details=dict(reasoning_tokens=125)),
        dict(**base, prompt_tokens_details=dict(cache_creation_input_tokens=6250)),
    ]


def vectors() -> list[dict]:
    samples = []
    for p in get_args(CloudProvider.__value__):
        cases = examples(p)
        cases += [
            {**cases[0], "total_tokens": 0},
            {**cases[0], "total_tokens": False},
            {"usage": cases[0]},
            {**cases[0], "unknown": 7},
        ]
        for raw in cases:
            result = inspect_usage(p, json.dumps(raw).encode())
            samples.append(
                {
                    "provider": p,
                    "input": raw,
                    "expect": asdict(result) if isinstance(result, Counts) else result,
                }
            )
    return samples


if __name__ == "__main__":
    print(json.dumps(vectors(), ensure_ascii=False, indent=2))
