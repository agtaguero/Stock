import pytest

from services.market import fixture
from services.market.tape_pack import decode, encode


def test_pack_matches_all_candles_and_receipt_times():
    for stock in (*fixture.STOCKS, *fixture.INDICES):
        data = encode(stock)
        assert decode(stock, data) == fixture._tape(stock)
        for damaged in (b"", data[:-1], data[:-1] + bytes([data[-1] ^ 1])):
            with pytest.raises(ValueError):
                decode(stock, damaged)
    with pytest.raises(ValueError):
        decode(fixture.STOCKS[1], encode(fixture.MAIN))
