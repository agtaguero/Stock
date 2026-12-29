"""Build an explicit, transient desktop load test from the quant fixture."""

from typing import Any

from packages.contracts.schema import LoadTick
from services.market.instruments import hhmmss


def load_sample() -> dict[str, Any]:
    from services.quant.load import synthetic_frames

    frame, daily = synthetic_frames()
    rows: list[dict[str, Any]] = []
    history: dict[str, list[dict[str, Any]]] = {}
    for identity, date, fen in daily.iter_rows():
        series = history.setdefault(f"TEST{int(identity[6:]):04d}", [])
        # Only closes are present in the deterministic factor sample. The other
        # candle fields are synthetic display inputs, never used for the factors.
        opening = series[-1]["close"] if series else (fen - 1) / 100
        price = fen / 100
        series.append(
            dict(
                time=f"{date} 15:00:00",
                open=opening,
                close=price,
                high=max(opening, price),
                low=min(opening, price),
                average=price,
                volume=(len(series) + 1) * 100,
                complete=True,
            )
        )
    for identity, previous, current, _volume in frame.iter_rows():
        number = int(identity[6:])
        symbol = f"TEST{number:04d}"
        price = current / 100
        spark = [bar["close"] for bar in history.get(symbol, [])[-16:]]
        rows.append(
            dict(
                symbol=symbol,
                name=f"样本 {number:04d}",
                prevClose=previous / 100,
                price=price,
                spark=[*spark, price] if spark else [previous / 100, price],
                time="14:32:08",
            )
        )
    return {"quotes": rows, "history": history}


def price_vector(sequence: int) -> LoadTick:
    """Advance every synthetic stock by one cent per second, without loading Polars.

    The seed matches services.quant.load.synthetic_frames exactly. The small
    triangle waves use different phases, never leave the synthetic price band
    and make a resumed sequence independent of wall time or other windows.
    """
    if type(sequence) is not int or not 1 <= sequence <= 600:
        raise ValueError("合成行情序号超出范围")
    prices = []
    for i in range(5000):
        seed = 1000 + i % 1900 + i % 11 - 5
        width = 8 + i % 19
        phase = (i * 7) % (2 * width)
        shift = abs(phase - width) - abs((phase + sequence) % (2 * width) - width)
        prices.append(seed + shift)
    return LoadTick(
        dataset="p0-load/v1",
        sequence=sequence,
        at=hhmmss(14 * 3600 + 32 * 60 + 8 + sequence),
        pricesFen=prices,
    )
