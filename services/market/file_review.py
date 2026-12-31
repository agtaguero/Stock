"""One short-lived, in-memory comparison index for the local main window."""

from secrets import token_hex
from threading import Lock, Timer
from time import monotonic

from packages.contracts.local import FileComparison, FileReview, IssueKind, ReviewPage
from services.market.file_comparison import ComparisonIndex, prepare_envelope

# Absolute lifetime, not extended by queries. The renderer can rebuild from the original pair.
TTL = 120


class FileReviews:
    def __init__(self) -> None:
        self._lock = Lock()
        self._timer: Timer | None = None
        self._current: tuple[str, float, ComparisonIndex] | None = None

    def discard(self, ticket: str | None = None) -> None:
        with self._lock:
            if self._current and (ticket is None or self._current[0] == ticket):
                self._current = None
                if self._timer:
                    self._timer.cancel()
                    self._timer = None

    def open(self, data: bytes, query: str, kind: IssueKind, page: int) -> FileReview:
        # The common service comparison lock serializes heavy parses and caps peak memory.
        self.discard()
        index = prepare_envelope(data)
        result = index.page(query, kind, page)
        ticket = token_hex(16)
        with self._lock:
            self._current = (ticket, monotonic() + TTL, index)
            self._timer = Timer(TTL, self.discard, args=(ticket,))
            self._timer.daemon = True
            self._timer.start()
        return FileReview(ticket=ticket, result=result)

    def page(self, request: ReviewPage) -> FileComparison | None:
        with self._lock:
            current = self._current
            if not current or current[0] != request.ticket or monotonic() >= current[1]:
                return None
            return current[2].page(request.query, request.kind, request.page)
