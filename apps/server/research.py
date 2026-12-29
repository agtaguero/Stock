"""Offline control plane. No endpoint accepts evidence, model text, fee amounts or executable code."""

import asyncio
import logging
from typing import Annotated

from fastapi import APIRouter, Header, Query, Request
from sqlalchemy.exc import SQLAlchemyError

from packages.contracts.research import Operation, ResearchCommand, ResearchStatus
from services.foundation.storage import Conflict
from services.research.scheduler import OwnershipLost, Scheduler

routes = APIRouter(prefix="/v1/research")
type Window = Annotated[Operation, Header(alias="X-Stock-Window")]


@routes.get("")
def get_research(
    request: Request,
    operation: Operation | None = None,
    plan: Annotated[int, Query(ge=1, le=2**53 - 1)] | None = None,
) -> ResearchStatus:
    return request.app.state.research.status(operation, plan)


@routes.post("/commands")
def control(request: Request, command: ResearchCommand, controller: Window) -> ResearchStatus:
    return request.app.state.research.command(command, controller)


@routes.post("/presence/{state}")
def presence(request: Request, state: str, controller: Window) -> None:
    if state not in ("open", "closed"):
        raise Conflict("未知窗口状态")
    request.app.state.research.presence(controller, state == "open")


async def supervise(scheduler: Scheduler, stop: asyncio.Event, delay: float) -> None:
    while not stop.is_set():
        try:
            await asyncio.wait_for(stop.wait(), timeout=delay)
        except TimeoutError:
            try:
                await asyncio.to_thread(scheduler.tick)
            except OwnershipLost:
                # Another process owns this database now. Do not try to regain leadership.
                return
            except (Conflict, ValueError, LookupError, RuntimeError, SQLAlchemyError, OSError):
                logging.getLogger(__name__).error("离线研究暂时中断，未确认的回执不会重发")
                try:
                    await asyncio.to_thread(scheduler.fail_closed)
                except (Conflict, SQLAlchemyError, OSError):
                    return
