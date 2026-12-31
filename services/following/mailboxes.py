"""Project the last confirmed fictional update for the current subscription only."""

from typing import Literal

from packages.contracts.pilot import PilotChannel, PilotFollow, PilotMailbox, PilotPreview
from services.following import fixtures
from services.following.inbox import CHANNELS, Inbox
from services.following.p2_notices import preview


def _timeline_matches(inbox: Inbox, report: PilotFollow) -> bool:
    if (
        inbox.run != report.run
        or inbox.phase != report.phase
        or inbox.restored != report.restored
        or report.strategy != fixtures.VERSION
        or report.symbol != fixtures.SYMBOL
        or report.shares != fixtures.SHARES
        or report.limitFen != fixtures.LIMIT
        or report.activeAt != fixtures.clock(0)
        or report.stopAt != fixtures.clock(fixtures.STOP)
        or len(report.timeline) != len(inbox.timeline)
    ):
        return False
    if not report.run:
        return not report.timeline and report.phase == "idle"
    if not report.timeline or report.phase == "idle":
        return False
    expected = fixtures.opened(report.run)
    if report.phase != "active":
        expired = report.phase == "expired" or (
            report.phase == "corrected" and len(report.timeline) == 4
        )
        expected.extend(fixtures.finished(report.run, expire=expired))
        if report.phase == "corrected":
            expected.append(fixtures.correction(expected[-1]))
    if len(report.timeline) != len(expected):
        return False
    for stored, shown, standard in zip(inbox.timeline, report.timeline, expected, strict=True):
        if stored.model_copy(update={"deliveries": []}) != standard:
            return False
        if shown.model_copy(update={"deliveries": []}) != standard:
            return False
    return True


def _one(inbox: Inbox, report: PilotFollow, channel: PilotChannel, coherent: bool) -> PilotMailbox:
    def invalid() -> PilotMailbox:
        return PilotMailbox(channel=channel, mode="off", state="invalid", preview=None)

    settings = [p for p in inbox.subscriptions if p.team == "B" and p.channel == channel]
    public = [p for p in report.subscriptions if p.team == "B" and p.channel == channel]
    if not coherent or len(settings) != 1 or public != [settings[0].view()]:
        return invalid()

    sub = settings[0]
    mode: Literal["team", "risk-only", "off"]
    if sub.allows("B", "order", fixtures.SYMBOL):
        mode = "team"
    else:
        risk = sub.allows("B", "risk", fixtures.SYMBOL) and sub.allows("B", "exit", fixtures.SYMBOL)
        mode = "risk-only" if risk else "off"
        return PilotMailbox(channel=channel, mode=mode, state="inactive", preview=None)
    if not report.run:
        return PilotMailbox(channel=channel, mode=mode, state="idle", preview=None)
    # A re-subscription to the same channel does not resurrect old receipts.
    if not inbox.current(channel):
        return PilotMailbox(channel=channel, mode=mode, state="next", preview=None)
    for stored, shown in zip(inbox.timeline, report.timeline, strict=True):
        old = [d for d in stored.deliveries if d.channel == channel]
        new = [
            d.model_copy(update={"actions": []}) for d in shown.deliveries if d.channel == channel
        ]
        if len(new) > 1 or old != new:
            return invalid()

    # A missing or unconfirmed latest receipt must not reveal a superseded
    # order or substitute the plan that was acknowledged before it.
    latest = report.timeline[-1]
    deliveries = [d for d in latest.deliveries if d.channel == channel]
    if len(deliveries) != 1:
        return invalid()
    delivery = deliveries[0]
    if delivery.eventId != latest.id or delivery.version != latest.version:
        return invalid()
    if delivery.state != "confirmed":
        if delivery.confirmedAt is not None:
            return invalid()
        return PilotMailbox(channel=channel, mode=mode, state=delivery.state, preview=None)
    if delivery.confirmedAt is None:
        return invalid()
    parent = report.timeline[-2] if latest.kind == "correct" else None
    try:
        copy = preview(latest, channel, parent=parent, run=report.run)
    except ValueError:
        return invalid()
    return PilotMailbox(
        channel=channel,
        mode=mode,
        state="ready",
        preview=PilotPreview(
            eventId=latest.id,
            original=parent.id if parent else None,
            version=latest.version,
            confirmedAt=delivery.confirmedAt,
            subject=copy.subject,
            body=copy.body,
        ),
    )


def current_mailboxes(inbox: Inbox, report: PilotFollow) -> list[PilotMailbox]:
    """No external recipient, dispatch, queue mutation or new as-of calculation."""
    coherent = _timeline_matches(inbox, report)
    return [_one(inbox, report, channel, coherent) for channel in CHANNELS]
