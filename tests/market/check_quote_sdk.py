"""Exercise the pinned SDK without a network. Only the optional job installs it."""

import io
import unittest
from contextlib import redirect_stdout
from datetime import date
from unittest.mock import patch

import httpx

from infrastructure.development import quote_history as qa


class OfficialClient(unittest.TestCase):
    def test_anonymous_query_and_column_types(self):
        payload = {
            "data": {
                "timestamp": [1767542400000],
                "open": [10.5],
                "high": [11.0],
                "low": [10.01],
                "close": [10.9],
            }
        }
        with (
            patch.object(
                httpx.Client, "send", return_value=httpx.Response(200, json=payload)
            ) as send,
            patch.dict(
                "os.environ",
                {"TICKFLOW_API_KEY": "", "TICKFLOW_FREE_BASE_URL": "https://example.invalid"},
            ),
        ):
            doc = qa.daily_columns("600667.SH")
        send.assert_called_once()
        request = send.call_args.args[0]
        self.assertEqual(request.method, "GET")
        self.assertEqual(
            str(request.url),
            "https://free-api.tickflow.org/v1/klines?symbol=600667.SH&period=1d&count=30&adjust=none",
        )
        for field in ("x-api-key", "authorization", "cookie"):
            self.assertNotIn(field, request.headers)
        self.assertEqual(
            qa.history(doc, "600667.SH", date(2026, 1, 6)),
            {date(2026, 1, 5): qa.bar("10.5", "11", "10.01", "10.90")},
        )

    def test_access_denied_stops_without_retry_or_raw_error(self):
        output = io.StringIO()
        with (
            patch.object(
                httpx.Client, "send", return_value=httpx.Response(403, json={"message": "private"})
            ) as send,
            patch.dict("os.environ", {"TICKFLOW_API_KEY": ""}),
            patch.object(qa, "fetch") as other,
            redirect_stdout(output),
        ):
            self.assertEqual(qa.main("SH"), 1)
        send.assert_called_once()
        other.assert_not_called()
        self.assertEqual(output.getvalue().strip(), "history HTTP 403")
