"""Reproduce the fixed B fixture using the same rule as the local desktop."""

from services.following.delay import Observation, Quote, compare


def example() -> list[Observation]:
    return compare(
        (
            Quote(1, 1, 2040),
            Quote(69, 71, 2030),  # Late arrival from before the one-minute cutoff.
            Quote(72, 72, 2051),  # Above limit.
            Quote(75, 75, 2045),
            Quote(311, 311, 2036),
            Quote(911, 911, 2048),
            Quote(1811, 1811, 2010),  # After cancellation.
        ),
        limit_fen=2050,
        stop_s=1500,
        phone_received_s=10,
        email_received_s=40,
    )


if __name__ == "__main__":
    print("虚构模拟委托 · 单位为秒和分/股 · 仅核对时点，不代表成交")
    print("情景\t起算秒\t状态\t可见秒\t卖一价\t相对团队差额")
    observations = example()
    reference = observations[0].quote
    for row in observations:
        q = row.quote
        print(
            row.label,
            row.start_s,
            row.status,
            q.visible_s if q else "—",
            q.ask_fen if q else "—",
            f"{q.ask_fen - reference.ask_fen:+d}" if q and reference else "—",
            sep="\t",
        )
