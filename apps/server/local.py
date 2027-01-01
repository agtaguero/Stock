"""Local desktop tools. The standalone server does not register these paths."""

from contextlib import contextmanager
from dataclasses import asdict
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Body, HTTPException, Query, Request

from packages.contracts.local import (
    AsOfQuery,
    AsOfReport,
    DailySeries,
    EndReview,
    FileComparison,
    FileReview,
    ImportCommit,
    ImportPreview,
    IncomeReview,
    IssueKind,
    JointClocks,
    LocalEdition,
    LocalProbe,
    LocalSymbol,
    ProbeCommand,
    QuoteEvidence,
    QuoteFreshness,
    QuotePairReport,
    ReviewPage,
    Ticket,
)
from packages.contracts.pilot import PilotArchive, PilotCommand, PilotStatus
from services.foundation.storage import Conflict
from services.market.export_table import TableError, split_pair
from services.market.file_comparison import compare_envelope
from services.market.imports import DailyImportError
from services.market.local_history import list_editions, series

routes = APIRouter(prefix="/v1/local")
type Version = Annotated[int, Query(ge=1, le=2**53 - 1)]


@routes.get("/pilot")
def pilot(request: Request) -> PilotStatus:
    return request.app.state.pilot.read()


@routes.get("/pilot/archive")
def pilot_log(request: Request, before: Version | None = None) -> PilotArchive:
    return request.app.state.pilot.archive(before)


@routes.get("/pilot/archive/{revision}")
def pilot_snapshot(request: Request, revision: int) -> PilotStatus:
    if not 1 <= revision <= 2**53 - 1:
        raise HTTPException(422, "无效的修订号")
    return request.app.state.pilot.read(revision)


@routes.post("/pilot/commands")
def control_pilot(request: Request, command: PilotCommand) -> PilotStatus:
    return request.app.state.pilot.apply(command)


@routes.post("/quote-evidence")
def quote_evidence(
    request: Request, data: Annotated[bytes, Body(media_type="application/octet-stream")]
) -> QuoteEvidence:
    from services.market.quote_evidence import inspect_quotes

    lock = request.app.state.comparison_lock
    if not lock.acquire(blocking=False):
        raise HTTPException(409, "另一份文件正在核对，请稍后再试")
    try:
        audit = inspect_quotes(data)
        return QuoteEvidence.model_validate(
            {
                **asdict(audit),
                "file_received_at": audit.file_received_at.isoformat(),
                "file_checked_at": audit.file_checked_at.isoformat(),
            }
        )
    except TableError as exc:
        raise HTTPException(422, str(exc)) from None
    finally:
        lock.release()


@contextmanager
def _fixed_clock_check(request: Request):
    if request.query_params:
        raise HTTPException(422, "检查时段固定，无需附加查询参数")
    lock = request.app.state.comparison_lock
    if not lock.acquire(blocking=False):
        raise HTTPException(409, "另一份文件正在核对，请稍后再试")
    try:
        yield
    except TableError as exc:
        raise HTTPException(422, str(exc)) from None
    finally:
        lock.release()


def _freshness(request: Request, data: bytes | None) -> QuoteFreshness:
    with _fixed_clock_check(request):
        if data is None:
            from services.market.p2_freshness_demo import sample

            return QuoteFreshness.model_validate({"mode": "synthetic", **sample()})
        from services.market.p2_freshness import assess

        return QuoteFreshness.model_validate({"mode": "local", **assess(data)})


def _joint_clocks(request: Request, data: bytes | None) -> JointClocks:
    with _fixed_clock_check(request):
        if data is None:
            from services.market.p2_joint_demo import sample

            result = sample()
            mode = "synthetic"
        else:
            from services.market.p2_joint import compare

            result = compare(*split_pair(data))
            mode = "local"
        for side in ("left", "right"):
            result[side]["mode"] = mode
        return JointClocks.model_validate(result)


@routes.get("/joint-clocks/sample")
def demo_joint_clocks(request: Request) -> JointClocks:
    return _joint_clocks(request, None)


@routes.post("/joint-clocks")
def check_joint_clocks(
    request: Request, data: Annotated[bytes, Body(media_type="application/octet-stream")]
) -> JointClocks:
    return _joint_clocks(request, data)


@routes.get("/quote-freshness/sample")
def demo_freshness(request: Request) -> QuoteFreshness:
    return _freshness(request, None)


@routes.post("/quote-freshness")
def check_freshness(
    request: Request, data: Annotated[bytes, Body(media_type="application/octet-stream")]
) -> QuoteFreshness:
    return _freshness(request, data)


@routes.get("/quote-pairs/sample")
def quote_sample() -> QuotePairReport:
    from services.market.p2_audit import desktop_report

    return QuotePairReport.model_validate(desktop_report(None))


@routes.post("/quote-pairs")
def quote_pairs(
    request: Request,
    data: Annotated[bytes, Body(media_type="application/octet-stream")],
    cutoff: Annotated[str | None, Query(max_length=32)] = None,
) -> QuotePairReport:
    from services.market.p2_audit import desktop_report

    if len(request.query_params.getlist("cutoff")) > 1 or set(request.query_params) - {"cutoff"}:
        raise HTTPException(422, "请只指定一个可用截止时刻")
    lock = request.app.state.comparison_lock
    if not lock.acquire(blocking=False):
        raise HTTPException(409, "另一组文件正在核对，请稍后再试")
    try:
        return QuotePairReport.model_validate(desktop_report(data, cutoff))
    except TableError as exc:
        raise HTTPException(422, str(exc)) from None
    finally:
        lock.release()


@routes.post("/as-of")
def as_of(request: Request, command: AsOfQuery) -> AsOfReport:
    from services.market.point_in_time import audit_edition

    try:
        return audit_edition(request.app.state.store, command)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@routes.post("/preview")
def preview(
    request: Request, data: Annotated[bytes, Body(media_type="application/octet-stream")]
) -> ImportPreview:
    if request.headers.get("content-type") != "application/octet-stream":
        raise HTTPException(415, "请选择 CSV 或 JSON 文件")
    try:
        return request.app.state.local.preview(data)
    except DailyImportError as exc:
        raise HTTPException(422, str(exc)) from None


@routes.post("/compare-files")
def compare_files(
    request: Request,
    data: Annotated[bytes, Body(media_type="application/octet-stream")],
    query: Annotated[str, Query(pattern=r"^([0-9]{0,6}|[0-9]{6}\.(SH|SZ|BJ))$")] = "",
    kind: IssueKind = "different",
    page: Annotated[int, Query(ge=1, le=1000)] = 1,
    indexed: bool = False,
) -> FileComparison | FileReview:
    lock = request.app.state.comparison_lock
    if not lock.acquire(blocking=False):
        raise HTTPException(409, "另一组文件正在核对，请稍后再试")
    try:
        if indexed:
            return request.app.state.reviews.open(data, query, kind, page)
        return compare_envelope(data, query=query, kind=kind, page=page)
    except DailyImportError as exc:
        raise HTTPException(422, str(exc)) from None
    finally:
        lock.release()


@routes.post("/review/page")
def review_page(request: Request, command: ReviewPage) -> FileComparison | None:
    try:
        return request.app.state.reviews.page(command)
    except DailyImportError as exc:
        raise HTTPException(422, str(exc)) from None


@routes.post("/review/discard")
def discard_review(request: Request, command: EndReview) -> None:
    request.app.state.reviews.discard(command.ticket)


@routes.post("/income")
def income(
    request: Request, data: Annotated[bytes, Body(media_type="application/octet-stream")]
) -> IncomeReview:
    from services.market.income import review_income

    lock = request.app.state.comparison_lock
    if not lock.acquire(blocking=False):
        raise HTTPException(409, "另一份文件正在核对，请稍后再试")
    try:
        return review_income(data)
    except TableError as exc:
        raise HTTPException(422, str(exc)) from None
    finally:
        lock.release()


@routes.post("/commit")
def commit(request: Request, command: ImportCommit) -> LocalEdition:
    return request.app.state.local.commit(command)


@routes.post("/discard")
def discard(request: Request, ticket: Ticket) -> None:
    request.app.state.local.discard(ticket)


@routes.get("/editions")
def editions(request: Request, before: Version | None = None) -> list[LocalEdition]:
    return list_editions(request.app.state.store, before)


@routes.get("/series")
def bars(
    request: Request,
    version: Version,
    query: Annotated[str, Query(max_length=32)] = "",
    symbol: LocalSymbol | None = None,
    before: date | None = None,
) -> DailySeries:
    return series(
        request.app.state.store,
        version,
        query.strip(),
        symbol,
        before.isoformat() if before else None,
    )


@routes.post("/probe")
def probe(request: Request, command: ProbeCommand) -> LocalProbe:
    # A sync handler runs in the worker threadpool. Never leave this lock on a
    # cancelled browser promise or let an HTTP retry dispatch another probe.
    from services.research.model_probe import probe_local
    from services.research.model_protocol import ProbeError

    lock = request.app.state.probe_lock
    if not lock.acquire(False):
        raise Conflict("正在核验本机模型，请等待本次结束")
    try:
        result = probe_local(
            command.protocol,
            command.model,
            enabled=command.enabled,
            port=command.port,
            mode=command.mode,
        )
        return LocalProbe.model_validate(asdict(result))
    except ProbeError as exc:
        raise HTTPException(422, str(exc)) from None
    finally:
        lock.release()
