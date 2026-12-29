"""Packaging-time copy of the immutable demonstration prints, never of personal data."""

from hashlib import sha256
from pathlib import Path
from struct import Struct

from .fixture import INDICES, STOCKS, Candle, Listing, Print, _generate_tape
from .instruments import DEMO_DAY, STARTS

# Fixed-width data only. No executable serialization or user-selectable paths.
_MAGIC = b"GC20261229/1"
_BAR = Struct("<BIIIIIQ")
_TRADE = Struct("<HHII")
type Tape = tuple[tuple[Candle, ...], tuple[tuple[Print, ...], ...]]


def encode(stock: Listing) -> bytes:
    bars, trades = _generate_tape(stock)
    body = bytearray()
    for bar, batch in zip(bars, trades, strict=True):
        body.extend(
            _BAR.pack(len(batch), bar.opening, bar.high, bar.low, bar.close, bar.shares, bar.amount)
        )
        for trade in batch:
            body.extend(_TRADE.pack(*trade))
    key = _MAGIC + stock.symbol.encode("ascii")
    return key + sha256(body).digest() + body


def decode(stock: Listing, content: bytes) -> Tape:
    key = _MAGIC + stock.symbol.encode("ascii")
    body = memoryview(content)[len(key) + 32 :]
    if not content.startswith(key) or content[len(key) : len(key) + 32] != sha256(body).digest():
        raise ValueError("演示行情包不匹配")
    bars, trades = [], []
    offset = 0
    for second in STARTS:
        count, opening, high, low, close, shares, amount = _BAR.unpack_from(body, offset)
        offset += _BAR.size
        end = offset + count * _TRADE.size
        if not count or end > len(body):
            raise ValueError("演示逐笔缺失")
        bars.append(Candle(DEMO_DAY, second, opening, high, low, close, shares, amount))
        trades.append(tuple(Print(*row) for row in _TRADE.iter_unpack(body[offset:end])))
        offset = end
    if offset != len(body):
        raise ValueError("演示行情长度不符")
    return tuple(bars), tuple(trades)


def bundled(stock: Listing) -> Tape:
    if stock not in (*STOCKS, *INDICES):
        return _generate_tape(stock)
    path = Path(__file__).with_name("tape") / stock.symbol
    return decode(stock, path.read_bytes())


def build(directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for stock in (*STOCKS, *INDICES):
        path = directory / stock.symbol
        path.write_bytes(encode(stock))
        if decode(stock, path.read_bytes()) != _generate_tape(stock):
            raise RuntimeError("打包后的行情与原始逐笔不一致")


if __name__ == "__main__":
    import sys

    build(Path(sys.argv[1]))
