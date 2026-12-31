"""Dated fictional research records. This module never calls a model."""

from datetime import datetime, time

from packages.contracts.intake import TeamRound, TeamViewpoint
from services.market.instruments import DEMO_DAY, SHANGHAI

from .independent import Comparison
from .pilot_teams import Seat


def _when(hms: str) -> datetime:
    return datetime.combine(DEMO_DAY, time.fromisoformat(hms), tzinfo=SHANGHAI)


def _build(
    topic: str,
    at: datetime,
    frozen: str,
    records: tuple[tuple[Seat, str, TeamViewpoint], ...],
    director: tuple[str, str],
    discussion: tuple[str, str],
) -> TeamRound:
    case = Comparison(topic, tuple(s for s, _, _ in records), _when(frozen))
    for manager, _, view in records:
        case.challenge(manager, view.counter)
    for stamp in sorted({*(t for _, t, _ in records), director[0], discussion[0]}):
        if _when(stamp) > at:
            break
        case.advance(_when(stamp))
        for manager, sent, view in records:
            if sent == stamp:
                case.submit(manager, view)
        if stamp == director[0]:
            case.director(director[1])
        if stamp == discussion[0]:
            case.discuss(discussion[1])
    case.advance(at)
    return case.snapshot()


def rounds(at: str) -> list[TeamRound]:
    now = _when(at)
    if now < _when("13:56:00"):
        return []
    hc = _build(
        "HC",
        now,
        "13:56:00",
        (
            (
                Seat("C", "C-1", "deepseek"),
                "14:19:00",
                TeamViewpoint(
                    stance="raise",
                    basis="12 月 28 日行业轮动信号转向机械设备。",
                    counter="轮动信号今年只对过一半，同类持仓可能一起回落。",
                    nextReview="20 个交易日后核验，行业信号转弱则提前复核。",
                    intent="建议由 12.0% 提到 13.6%，尚未经主账户风控。",
                ),
            ),
            (
                Seat("A", "A-1", "openai"),
                "14:23:00",
                TeamViewpoint(
                    stance="object",
                    basis="12 月 28 日机械设备合计 34%，三只标的同向波动。",
                    counter="三季报中海川精工新增订单增长。",
                    nextReview="机械设备降到 30% 以下，再核对分散效果。",
                    intent="明确反对加仓，维持原研究建议。",
                ),
            ),
        ),
        ("14:31:00", "不追加。即使没有反对，拟议的 13.6% 也超过单只 12% 的上限。未生成委托。"),
        ("14:38:00", "保留 C 队的方向判断。到期按同一基准复查，风险拦截与方向对错分别记录。"),
    )
    if now < _when("15:52:00"):
        return [hc]
    cy = _build(
        "CY",
        now,
        "15:52:00",
        (
            (
                Seat("A", "A-1", "openai"),
                "16:02:00",
                TeamViewpoint(
                    stance="observe",
                    basis="12 月 24 日公告核实 3.2 亿元订单，尚不能确认何时计入收入。",
                    counter="签约是真实的经营进展，单凭量价也不能排除订单的影响。",
                    nextReview="下次披露收入确认进度时，再看交付时点。",
                    intent="继续观察，本题不增加目标。",
                ),
            ),
            (
                Seat("B", "B-2", "openai"),
                "16:19:00",
                TeamViewpoint(
                    stance="test",
                    basis="10:32 这一分钟成交约为平时的 8 倍。探索样本可检验 5 日延续。",
                    counter="换手会侵蚀收益。扣费后没有跑赢基准就应停止采用。",
                    nextReview="v3.3 封存后只用新样本复验，原版失败记录保留。",
                    intent="仅建议继续验证。队内试算 5%，按 30% 获配折算 1.5%，有效目标仍为零。",
                ),
            ),
            (
                Seat("C", "C-1", "deepseek"),
                "16:41:00",
                TeamViewpoint(
                    stance="observe",
                    basis="本轮迟交的第三方核对材料。",
                    counter="流动性证据仍然不足。",
                    nextReview="下一轮重新登记。",
                    intent="等待新的公开材料。",
                ),
            ),
        ),
        (
            "16:20:00",
            "暂不买入。15:20 的验证结果显示扣费后 4.2%，未超过 5.0% 基准。主模拟账户有效目标 0，没有委托。",
        ),
        ("17:00:00", "后续分开复核合同兑现和换手成本。讨论不替代独立意见，也不补签缺报。"),
    )
    return [hc, cy]
