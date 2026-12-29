"""Independent numeric holdout. Freeze the template and model before the first run.

Invoke as a separate process with exactly the same arguments as model_sweep.
The original controls, protocol, verifier, pair scoring and exit codes stay fixed.
"""

from random import Random
from unittest.mock import patch

from tests.performance import model_sweep

HOLDOUT_SEED = 73320917


def amounts(rounds: int) -> list[tuple[int, int]]:
    """Eight blocks of four pairs. No value is copied from a prior test result."""
    if type(rounds) is not int or not 1 <= rounds <= model_sweep.MAX_ROUNDS:
        raise ValueError(f"轮数需在 1 至 {model_sweep.MAX_ROUNDS} 之间")
    rng = Random(HOLDOUT_SEED)
    pairs: list[tuple[int, int]] = []
    while len(pairs) < rounds:
        prefix = rng.randrange(11, 100)
        tail = rng.randrange(11, 100)
        zeros = rng.randrange(4, 9)
        high = prefix * 10 ** (zeros + 3)
        # Shift the same two digits one place inside a long run of zeros.
        pairs.append((high + tail, high + 10 * tail))
        long_loss = -rng.randrange(10**10, 10**12)
        pairs.append((long_loss, long_loss + rng.choice((-1, 1))))
        # Change the sign and preserve magnitude. Mirror the direction in each block.
        signed = rng.randrange(101, 1000) * 10 ** rng.randrange(4, 8) + rng.randrange(1, 10)
        if len(pairs) % 8 == 6:
            signed = -signed
        pairs.append((signed, -signed))
        # Two independent long amounts with no controlled edit distance.
        pairs.append((rng.randrange(10**9, 10**12), rng.randrange(10**9, 10**12)))
    return pairs[:rounds]


def main() -> int:
    # Test-process-only fixture substitution. Keep the public application and
    # the initial numeric suite byte-for-byte identical to the baseline.
    with (
        patch.object(model_sweep, "SEED", HOLDOUT_SEED),
        patch.object(model_sweep, "amounts", amounts),
    ):
        return model_sweep.main()


if __name__ == "__main__":
    raise SystemExit(main())
