"""Project deliveries, dispositions and assignments on three independent clocks."""

from dataclasses import dataclass

from packages.contracts.intake import Intake, IntakeNote, IntakeTask


@dataclass(frozen=True, slots=True)
class IntakeArchive:
    """Sealed sample. A disposition cannot create a second copy of the original."""

    notes: tuple[IntakeNote, ...]
    tasks: tuple[IntakeTask, ...]

    def __post_init__(self) -> None:
        tasks = {t.key: t for t in self.tasks}
        notes = {n.key: n for n in self.notes}
        if len(tasks) != len(self.tasks) or len(notes) != len(self.notes):
            raise ValueError("任务和线索各自只能登记一次")
        for n in self.notes:
            d = n.decision
            if n.happened > n.received or (d and d.at < n.received):
                raise ValueError("必须先发生、再收到、再决定")
            if not d:
                continue
            if not all(s.strip() for s in (d.reason, d.owner, d.judge, d.nextStep, d.expires)):
                raise ValueError("缺少判断或复核依据")
            if d.action == "hold":
                if d.topic or d.estimateFen or d.checks or not d.observation:
                    raise ValueError("暂放不能立题或计入研究估算")
                continue
            if d.observation:
                raise ValueError("已立题的记录不能入暂放抽查")
            topic = tasks.get(d.topic or "")
            if not topic or topic.company != n.company:
                raise ValueError("缺少同一对象的课题")
            if d.action == "join":
                if topic.at > d.at or d.checks or d.estimateFen:
                    raise ValueError("只能并入已知课题，不能重算开题费用")
            elif (
                topic.kind != "open"
                or topic.trigger != n.key
                or topic.at != d.at
                or not d.checks
                or not all(t.strip() for t in d.checks.model_dump().values())
            ):
                raise ValueError("新立课题须有四项依据及同刻的派工")
        for t in self.tasks:
            if t.kind == "morning":
                if t.trigger or t.previous:
                    raise ValueError("早间排期不能归因于日内线索")
                continue
            note = notes.get(t.trigger or "")
            d = note.decision if note else None
            if not d or d.topic != t.key:
                raise ValueError("派工必须指向原始线索的判定")
            if t.kind == "open":
                if d.action != "open" or t.previous:
                    raise ValueError("新题只能来自立题记录")
            elif d.action != "join" or not (t.previous or "").strip() or t.at != d.at:
                raise ValueError("唤醒旧题须同刻追加合并记录并保留旧判断")

    def read(self, at: str) -> Intake:
        from .demo_rounds import rounds
        from .demo_sample import review

        rows = [
            n
            if n.decision is None or n.decision.at <= at
            else n.model_copy(update={"decision": None})
            for n in self.notes
            if n.received <= at
        ]
        return Intake(
            source="fixture",
            date="2026-12-29",
            at=at,
            notes=sorted(rows, key=lambda n: (n.received, n.key)),
            tasks=sorted((t for t in self.tasks if t.at <= at), key=lambda t: (t.at, t.key)),
            audit=review(rows, at),
            rounds=[
                r
                for r in rounds(at)
                if any(t.key == r.topic and t.at <= r.frozen for t in self.tasks)
            ],
        )
