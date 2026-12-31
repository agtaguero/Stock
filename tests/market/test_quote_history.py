import io
import unittest
from contextlib import redirect_stdout
from datetime import date
from unittest.mock import patch

from infrastructure.development import quote_history as qa

TODAY = date(2026, 1, 6)
SYMBOL = "600667.SH"
# 2026-01-05 at 00:00 Shanghai is still January 4 UTC.
DAY = 1767542400000


def raw():
    return {
        "endpoint": "quote",
        "ok": True,
        "data": [
            {"date": "2026-01-06", "open": "91.2", "high": "92", "low": "91", "last": "91.31"},
            {"date": "2026-01-05", "open": "91.2", "high": "92", "low": "91", "last": "91.30"},
        ],
    }


def history():
    return {
        "data": {
            "timestamp": [DAY, DAY + 86400000],
            "open": ["91.20", "91.20"],
            "high": [92, 92],
            "low": [91, 91],
            "close": ["91.3", "91.21"],
        }
    }


class CheckPriorBars(unittest.TestCase):
    def test_history_coverage_distinguishes_reference_from_observed_close(self):
        a, b = raw(), history()
        b["data"]["prev_close"] = ["92", "90.6"]
        a["data"][0].update(time="private", status=0, pre_close=None)
        # Optional cells from today must not enter the evidence or the comparison.
        counts = qa.evidence(a, b, qa.quote(a, SYMBOL, TODAY), qa.history(b, SYMBOL, TODAY))
        self.assertEqual(counts["quoteClockFieldDays"], 0)
        self.assertEqual(counts["quoteStatusFieldDays"], 0)
        self.assertEqual(counts["historyPrevCloseDays"], 1)
        self.assertEqual(counts["historyPriorRecordPairs"], 0)
        day = date(2026, 1, 7)
        counts = qa.evidence(a, b, qa.quote(a, SYMBOL, day), qa.history(b, SYMBOL, day))
        self.assertEqual(counts["quoteClockFieldDays"], 1)
        self.assertEqual(counts["quoteStatusFieldDays"], 1)
        self.assertEqual(counts["quotePrevCloseFieldDays"], 0)
        self.assertEqual(counts["historyPrevCloseDays"], 2)
        self.assertEqual(counts["historyPriorRecordPairs"], 1)
        self.assertEqual(counts["historyPriorRecordDifferences"], 1)
        self.assertNotIn("private", str(counts))
        # Reversing the SDK columns never moves a reference onto another date.
        b["data"]["prev_close"][1] = "91.30"
        for col in b["data"].values():
            col.reverse()
        counts = qa.evidence(a, b, qa.quote(a, SYMBOL, day), qa.history(b, SYMBOL, day))
        self.assertEqual(counts["historyPriorRecordDifferences"], 0)
        self.assertEqual(counts["historyPriorRecordPairs"], 1)

    def test_unmatched_intermediate_date_is_not_the_previous_record(self):
        a, b = raw(), history()
        a["data"][0]["date"] = "2026-01-07"
        for col in b["data"].values():
            col.append(col[-1])
        b["data"]["timestamp"][2] = DAY + 2 * 86400000
        b["data"]["prev_close"] = ["92", "91.30", "91.21"]
        day = date(2026, 1, 8)
        counts = qa.evidence(a, b, qa.quote(a, SYMBOL, day), qa.history(b, SYMBOL, day))
        self.assertEqual(counts["historyPrevCloseDays"], 2)
        self.assertEqual(counts["historyPriorRecordPairs"], 0)

    def test_absent_blank_and_invalid_references_remain_distinct(self):
        a, b = raw(), history()
        for col, missing, invalid in (
            ([], 1, 0),
            (None, 1, 0),
            (["", True], 1, 0),
            ([None, "92"], 1, 0),
            ([True, "92"], 0, 1),
            (["0", "92"], 0, 1),
            (["private", "92"], 0, 1),
        ):
            b["data"]["prev_close"] = col
            counts = qa.evidence(a, b, qa.quote(a, SYMBOL, TODAY), qa.history(b, SYMBOL, TODAY))
            self.assertEqual(counts["historyPrevCloseDays"], 0)
            self.assertEqual(counts["historyPrevCloseMissingDays"], missing)
            self.assertEqual(counts["historyPrevCloseInvalidDays"], invalid)
            self.assertNotIn("private", str(counts))

    def test_align_in_shanghai_keep_only_prior_days(self):
        a = qa.quote(raw(), SYMBOL, TODAY)
        b = qa.history(history(), SYMBOL, TODAY)
        self.assertEqual(list(a), [date(2026, 1, 5)])
        self.assertEqual(a, b)
        self.assertEqual(qa.compare(a, b)["equalOhlcDays"], 1)

    def test_unmatched_dates_and_differences_are_separate(self):
        a = qa.quote(raw(), SYMBOL, TODAY)
        b = qa.history(history(), SYMBOL, date(2026, 1, 7))
        b[date(2026, 1, 5)] = qa.bar("91.2", "92", "91", "91.30001")
        result = qa.compare(a, b)
        self.assertEqual(result["historyOnlyDays"], 1)
        self.assertEqual(result["commonDays"], 1)
        self.assertEqual(result["equalOhlcDays"], 0)
        self.assertEqual(result["differences"], {"open": 0, "high": 0, "low": 0, "close": 1})
        with self.assertRaises(ValueError):
            qa.compare(a, {})

    def test_reject_bad_or_repeated_days_stale_and_invalid_prices(self):
        data = raw()
        for extra in [
            {"stale": True},
            {"degraded": True},
            {"ok": False},
            {"symbol": "600666.SH"},
            {"data": data["data"] * 2},
            {"data": data["data"][::-1]},
        ]:
            with self.assertRaises(ValueError):
                qa.quote(data | extra, SYMBOL, TODAY)
        for value in [True, None, "0", "-2", "Inf", "1e2", "91.2 ", "90.99", "92.01"]:
            with self.assertRaises(ValueError):
                qa.bar("91.20", "92", "91", value)

    def test_reject_misaligned_columns_wrong_units_or_dates(self):
        for extra in [
            {"close": [91]},
            {"prev_close": [91]},
            {"prev_close": "11"},
            {"timestamp": [DAY - 86400000, DAY]},
            {"timestamp": [DAY, DAY]},
            {"timestamp": [DAY, DAY + 86400000 * 2]},
            {"timestamp": [DAY // 1000, DAY + 86400000]},
            {"symbol": "000001.SZ"},
        ]:
            doc = history()
            doc["data"].update(extra)
            with self.assertRaises(ValueError):
                qa.history(doc, SYMBOL, TODAY)

    def test_invalid_selection_does_not_connect_or_leak(self):
        output = io.StringIO()
        with patch.object(qa, "fetch") as get, redirect_stdout(output):
            self.assertEqual(qa.main("not-a-market"), 1)
            get.assert_not_called()
        self.assertNotIn("not-a-market", output.getvalue())

    def test_log_only_counts_one_request_per_service_no_retry(self):
        for value, expected in [(history(), 0), (OSError("private"), 1)]:
            output = io.StringIO()
            with (
                patch.object(qa, "shanghai_today", return_value=TODAY),
                patch.object(qa, "fetch", return_value=raw()) as get,
                patch.object(qa, "daily_columns", side_effect=[value]) as sdk,
                redirect_stdout(output),
            ):
                self.assertEqual(qa.main("SH"), expected)
                sdk.assert_called_once_with(SYMBOL)
                self.assertEqual(get.call_count, 1 - expected)
            for sensitive in ["91.2", "91.3", "private", "600667", "2026-01"]:
                self.assertNotIn(sensitive, output.getvalue())

    def test_no_inherited_key(self):
        with (
            patch.dict("os.environ", {"TICKFLOW_API_KEY": "test-only"}),
            self.assertRaises(ValueError),
        ):
            qa.daily_columns(SYMBOL)

    def test_redirects_and_oversized_body_are_rejected(self):
        self.assertIsNone(qa.NoRedirect().redirect_request(None, None, 302, "", {}, ""))
        with patch.object(qa, "build_opener") as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.status = 200
            response.read.return_value = b" " * qa.LIMIT + b"{}"
            with self.assertRaises(ValueError):
                qa.fetch("https://example.invalid")
            response.read.assert_called_once_with(qa.LIMIT + 1)
            request = opener.return_value.open.call_args.args[0]
            self.assertIsNone(request.get_header("Authorization"))
            self.assertIsNone(request.get_header("Cookie"))

    def test_service_and_instrument_are_fixed(self):
        with (
            patch.object(qa, "shanghai_today", return_value=TODAY),
            patch.object(qa, "fetch", return_value=raw()) as get,
            patch.object(qa, "daily_columns", return_value=history()) as sdk,
            redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(qa.main("SZ"), 0)
        get.assert_called_once_with("https://api.ashareapi.com/v1/quote?code=sz000001")
        sdk.assert_called_once_with("000001.SZ")

    def test_sdk_does_not_retry_or_forward_environment_base_url(self):
        from types import SimpleNamespace
        from unittest.mock import MagicMock

        free = MagicMock()
        api = free.return_value.__enter__.return_value.klines.get
        api.return_value = history()["data"]
        with (
            patch.dict("os.environ", {"TICKFLOW_API_KEY": "", "TICKFLOW_FREE_BASE_URL": "invalid"}),
            patch.dict(
                "sys.modules", {"tickflow": SimpleNamespace(TickFlow=SimpleNamespace(free=free))}
            ),
        ):
            self.assertEqual(qa.daily_columns(SYMBOL), history())
        self.assertEqual(free.call_args.kwargs["base_url"], "https://free-api.tickflow.org")
        self.assertEqual(free.call_args.kwargs["max_retries"], 0)
        api.assert_called_once_with(
            SYMBOL, period="1d", count=30, adjust="none", as_dataframe=False
        )
