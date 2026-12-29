"""Build an explicit, transient desktop load test from the quant fixture."""

from typing import Any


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
