"""One authority for demo research and, only on the desktop, isolated local tools."""

import asyncio
import hashlib
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from time import monotonic
from typing import Annotated, Any
from uuid import uuid4

from fastapi import FastAPI, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from apps.server import PROTOCOL, VERSION
from apps.server.jobs import compute, seed
from apps.server.realtime import DATASET, LAST, playback_schedule, snapshot, tick
from apps.server.research import routes, supervise
from packages.contracts.intake import Intake
from packages.contracts.schema import (
    AlertActivity,
    BackupReceipt,
    Batch,
    BatchPeriod,
    Calculation,
    Clock,
    Detail,
    Diagnostic,
    Health,
    Library,
    LoadSample,
    LoadTick,
    Page,
    Period,
    Preferences,
    Run,
    Snapshot,
    SourceCheck,
    Symbol,
    TestNotice,
    TrialArchive,
)
from services.foundation.storage import Conflict, Store
from services.market import demo
from services.research.scheduler import Scheduler


def build_api(
    root: Path,
    token: str,
    *,
    interval: float = 1.0,
    desktop: bool = False,
    research_interval: float = 1.0,
) -> FastAPI:
    if len(token) < 32 or not token.isascii() or not all(32 < ord(ch) < 127 for ch in token):
        raise ValueError("服务密钥应为至少 32 个无空格 ASCII 字符")
    expected = ("Bearer " + token).encode("ascii")
    instance = uuid4().hex
    symbols = [stock.symbol for stock in demo.STOCKS]
    runner = asyncio.Lock()
    subscriptions = 0

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.store = Store(root, symbols)
        try:
            if desktop:
                from threading import Lock

                from services.following.journal import Pilot
                from services.market.file_review import FileReviews
                from services.market.local_history import LocalHistory

                app.state.pilot = Pilot(app.state.store)
                app.state.reviews = FileReviews()
                app.state.local = LocalHistory(app.state.store)
                app.state.probe_lock = Lock()
                app.state.comparison_lock = Lock()
            app.state.research = Scheduler(app.state.store, "local" if desktop else "server")
            stop = asyncio.Event()
            worker = asyncio.create_task(supervise(app.state.research, stop, research_interval))
            try:
                yield
            finally:
                stop.set()
                await worker
        finally:
            if desktop and hasattr(app.state, "local"):
                app.state.local.discard()
                app.state.reviews.discard()
            app.state.store.close()

    app = FastAPI(
        title="Guanchao Stock",
        version=VERSION,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
    )
    app.include_router(routes)
    if desktop:
        from apps.server.local import routes as local_routes

        app.include_router(local_routes)
    app.state.instance = instance

    def storage() -> Store:
        return app.state.store

    def authorized(connection: Request | WebSocket) -> bool:
        # Browser clients have no direct access. Even loopback requires the bearer.
        values = connection.headers.getlist("authorization")
        return (
            "origin" not in connection.headers
            and len(values) == 1
            and secrets.compare_digest(values[0].encode("latin1"), expected)
        )

    @app.middleware("http")
    async def protect(request: Request, call_next):
        request_id = uuid4().hex
        if not authorized(request):
            return JSONResponse(
                {"detail": "未授权的连接"}, status_code=401, headers={"WWW-Authenticate": "Bearer"}
            )
        pinned = request.headers.get("x-stock-database")
        if pinned is not None and pinned != storage().identity:
            return JSONResponse({"detail": "资料库已变更，请重新选择后台"}, status_code=409)
        local_path = request.scope["path"].startswith("/v1/local/")
        if local_path and (
            not desktop or request.headers.getlist("x-stock-database") != [storage().identity]
        ):
            return JSONResponse({"detail": "仅供当前本机资料库使用"}, status_code=403)
        if request.method in ("POST", "PUT"):
            length = request.headers.get("content-length", "")
            max_length = 4096 if local_path else 3_000_000
            if request.scope["path"] in (
                "/v1/local/preview",
                "/v1/local/compare-files",
                "/v1/local/income",
                "/v1/local/quote-evidence",
                "/v1/local/quote-freshness",
                "/v1/local/quote-pairs",
            ):
                from services.market.export_table import MAX_BYTES

                max_length = (
                    2 * MAX_BYTES + 4
                    if request.scope["path"] in ("/v1/local/compare-files", "/v1/local/quote-pairs")
                    else MAX_BYTES
                )
                if request.headers.getlist("content-type") != ["application/octet-stream"]:
                    return JSONResponse({"detail": "需要二进制文件内容"}, status_code=415)
            if (
                not length.isascii()
                or not length.isdigit()
                or len(length) > 8
                or int(length) > max_length
                or "transfer-encoding" in request.headers
                or len(request.headers.getlist("content-length")) != 1
            ):
                return JSONResponse({"detail": "请求过大或长度未知"}, status_code=413)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Request-Id"] = request_id
        response.headers["X-Stock-Instance"] = instance
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid(_request: Request, _exc: RequestValidationError):
        return JSONResponse({"detail": "请检查时间、标的、分组和请求参数"}, status_code=422)

    @app.exception_handler(Conflict)
    async def conflict(_request: Request, exc: Conflict):
        return JSONResponse({"detail": str(exc)}, status_code=409)

    @app.get("/v1/health")
    def health() -> Health:
        store = storage()
        day, minute = store.batch("day"), store.batch("minute")
        return Health(
            instance=instance,
            database=store.identity,
            version=VERSION,
            protocol=PROTOCOL,
            dataset=DATASET,
            symbols=len(symbols),
            source="fixture",
            ai=False,
            trading=False,
            busy=runner.locked(),
            subscriptions=subscriptions,
            research=app.state.research.activity(),
            daily=Batch.model_validate(day) if day else None,
            minutes=Batch.model_validate(minute) if minute else None,
        )

    @app.get("/v1/diagnostics")
    def quality_checks() -> list[Diagnostic]:
        from services.market.diagnostics import diagnostics

        return [Diagnostic.model_validate(row) for row in diagnostics()]

    @app.get("/v1/diagnostics/source")
    def inspect_source(step: Annotated[int, Query(ge=0, le=13)]) -> SourceCheck:
        from services.market.source_replay import replay_source

        return SourceCheck.model_validate(replay_source(step))

    @app.get("/v1/snapshot")
    def view(at: Clock) -> Snapshot:
        return snapshot(at)

    @app.get("/v1/quotes")
    def page(
        at: Clock,
        offset: Annotated[int, Query(ge=0)] = 0,
        limit: Annotated[int, Query(ge=1, le=500)] = 100,
        baseline: str | None = None,
    ) -> Page:
        snap = snapshot(at)
        marker = hashlib.sha256(f"{instance}:{DATASET}:{at}".encode()).hexdigest()
        total = len(snap.quotes)
        if (offset or baseline is not None) and baseline != marker:
            raise Conflict("快照已变更，请重新读取第一页")
        if offset > total:
            raise HTTPException(422, "页码越界")
        end = min(total, offset + limit)
        return Page(
            **snap.model_dump(exclude={"quotes", "discoveries", "portfolio"}),
            quotes=snap.quotes[offset:end],
            snapshotId=marker,
            total=total,
            nextOffset=end if end < total else None,
        )

    @app.get("/v1/trial/{symbol}")
    def trial(symbol: Symbol, at: Clock) -> TrialArchive:
        data = demo.trial_archive(symbol, at)
        if not data:
            raise HTTPException(404, "这个时点没有可用的实验档案")
        return TrialArchive.model_validate(data)

    @app.get("/v1/intake")
    def get_intake(at: Clock) -> Intake:
        from services.research.demo_intake import archive

        return archive().read(at)

    @app.get("/v1/detail/{symbol}")
    def get_detail(symbol: Symbol, at: Clock, period: Period = "1d") -> Detail:
        if symbol not in symbols:
            raise HTTPException(404, "演示库未覆盖该标的")
        return Detail.model_validate(demo.detail(symbol, at, period))

    @app.get("/v1/notices/{library}")
    def receipts(library: Library, at: Clock) -> list[TestNotice]:
        # The transactional history is readable even if a socket closes before delivery.
        return storage().notices(DATASET, library, at)

    @app.get("/v1/alert-activity/{library}")
    def alert_activity(library: Library, at: Clock) -> AlertActivity:
        return storage().alert_activity(DATASET, library, at)

    @app.get("/v1/preferences/{library}")
    def preferences(library: Library) -> Preferences:
        return storage().preferences(library)

    @app.put("/v1/preferences/{library}")
    def save(
        library: Library,
        prefs: Preferences,
        idempotency_key: Annotated[str, Header(pattern=r"^[a-zA-Z0-9_-]{8,80}$")],
    ) -> Preferences:
        try:
            return storage().save(library, prefs, idempotency_key)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @asynccontextmanager
    async def slot():
        if runner.locked():
            raise HTTPException(409, "后台正忙，请等待本次离线计算结束")
        async with runner:
            try:
                yield
            except TimeoutError as exc:
                raise HTTPException(504, "离线任务超时，原版本未变") from exc
            except (RuntimeError, OSError, ValueError) as exc:
                raise HTTPException(503, "离线计算未完成，请检查样本和存储空间") from exc

    if desktop:
        from packages.contracts.pilot import ResourceCheck
        from packages.contracts.pilot_resources import ImpactLimits, PilotResources

        @app.post("/v1/local/pilot/resources")
        async def verify_resources(command: ResourceCheck) -> PilotResources:
            async with slot():
                return PilotResources.model_validate(await compute({"action": "pilot_resources"}))

        @app.post("/v1/local/pilot/limits")
        async def verify_limits(command: ResourceCheck) -> ImpactLimits:
            async with slot():
                return ImpactLimits.model_validate(await compute({"action": "impact_limits"}))

    @app.post("/v1/history/{period}")
    async def prepare(period: BatchPeriod) -> Batch:
        async with slot():
            return Batch.model_validate(await seed(storage(), period))

    @app.post("/v1/backup")
    async def make_backup() -> BackupReceipt:
        from services.foundation.backup import checkpoint

        async with slot():
            return BackupReceipt.model_validate(await asyncio.to_thread(checkpoint, storage().root))

    @app.post("/v1/load")
    async def synthetic() -> LoadSample:
        async with slot():
            return LoadSample.model_validate(await compute({"action": "load"}))

    @app.get("/v1/load/tick")
    def load_tick(sequence: Annotated[int, Query(ge=1, le=600)]) -> LoadTick:
        from apps.server.load import price_vector

        return price_vector(sequence)

    @app.get("/v1/runs")
    def list_runs() -> list[Run]:
        return storage().runs()

    @app.post("/v1/history/{period}/{batch_id}/verify")
    async def audit(period: BatchPeriod, batch_id: str) -> Batch:
        async with slot():
            store = storage()
            entry = await asyncio.to_thread(store.batch, period, batch_id)
            if not entry:
                raise HTTPException(404, "指定历史版本不存在")
            from services.market.history import verify_batch

            await asyncio.to_thread(verify_batch, store.root, entry)
            return Batch.model_validate(entry)

    @app.post("/v1/verify")
    async def verify(spec: Calculation) -> dict[str, Any]:
        async with slot():
            if spec.kind in ("history", "minute"):
                period = "day" if spec.kind == "history" else "minute"
                if spec.kind == "minute" and spec.symbol != "DEMO01":
                    raise HTTPException(422, "仅澄远动力提供 21 日同分钟数据")
                if spec.kind == "history" and spec.symbol == "DEMO02":
                    raise HTTPException(422, "松云材料缺少已确认日线")
                if not spec.batchId or spec.symbol not in symbols:
                    raise HTTPException(422, "请先指定已发布的版本和有效标的")
                store = storage()
                entry = await asyncio.to_thread(store.batch, period, spec.batchId)
                if not entry:
                    raise HTTPException(404, "找不到请求的历史版本")
                report = await compute(
                    {
                        "action": "history",
                        "batch": entry,
                        "root": str(store.root),
                        "symbol": spec.symbol,
                        "as_of": (
                            "2026-12-29T17:20:00+08:00"
                            if period == "day"
                            else "2026-12-29T10:33:00+08:00"
                        ),
                    }
                )
            else:
                report = await compute({"action": "fixture", "stress": spec.kind == "stress"})
            run = await asyncio.to_thread(storage().record_check, spec.kind, report)
            return {**report, "run_id": run.id, "created": run.created}

    @app.websocket("/v1/stream")
    async def subscribe(
        websocket: WebSocket,
        dataset: str,
        library: Library,
        after: int,
        session: str,
        outage_ms: Annotated[int, Query(ge=0, le=1000)] = 0,
        focus: Annotated[list[Symbol] | None, Query(max_length=4)] = None,
        period: Period = "1d",
    ) -> None:
        if not authorized(websocket):
            await websocket.close(code=1008)
            return
        requested = tuple(focus or ())
        if len(set(requested)) != len(requested) or any(s not in symbols for s in requested):
            await websocket.close(code=1008)
            return
        await websocket.accept()
        if dataset != DATASET or session != instance or not 0 <= after <= LAST:
            await websocket.close(code=4409, reason="refresh")
            return
        # All increments and decrements execute on the same asyncio event loop.
        nonlocal subscriptions
        subscriptions += 1
        try:
            # Only the initial wait uses the interrupted connection's elapsed time.
            # The deadline belongs to this subscription, independent of the wall clock.
            delay = max(interval / 10, interval - outage_ms / 1000)
            due = monotonic() + delay
            while after < LAST:
                try:
                    incoming = await asyncio.wait_for(websocket.receive(), timeout=delay)
                    if incoming["type"] != "websocket.disconnect":
                        await websocket.close(code=1008)
                    return
                except TimeoutError:
                    pass
                frame = await asyncio.to_thread(tick, after, storage(), library, requested, period)
                await websocket.send_text(frame.model_dump_json())
                after = frame.delta.sequence
                delivered = monotonic()
                due, delay = playback_schedule(due, delivered, interval)
            await websocket.close(code=1000, reason="done")
        except (WebSocketDisconnect, OSError):
            return
        finally:
            subscriptions -= 1

    return app
