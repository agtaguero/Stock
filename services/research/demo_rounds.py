"""Dated fictional research records. This module never calls a model."""

from datetime import datetime, time, timedelta

from packages.contracts.intake import TeamRound, TeamViewpoint
from services.market.instruments import DEMO_DAY, SHANGHAI

from .independent import Comparison, Critic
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
    screen_at: str | None = None,
) -> TeamRound:
    critics = tuple(Critic(m.team, "qwen" if m.team == "C" else "deepseek") for m, _, _ in records)
    case = Comparison(topic, tuple(s for s, _, _ in records), _when(frozen), critics=critics)
    # The two-minute offset is a fixture clock. Neither principal receives
    # the other teams' positions, including any delayed submissions.
    challenge_at = _when(frozen) + timedelta(minutes=2)
    if at >= challenge_at:
        case.advance(challenge_at)
        for critic, (_, _, view) in zip(critics, records, strict=True):
            case.challenge(critic, view.counter, view.invalidated)
    times = {*(t for _, t, _ in records), director[0], discussion[0]}
    if screen_at:
        times.add(screen_at)
    for stamp in sorted(times):
        if _when(stamp) > at:
            break
        case.advance(_when(stamp))
        for manager, sent, view in records:
            if sent == stamp:
                case.submit(manager, view)
        if stamp == screen_at:
            case.check_proposals()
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
                    evidence="12 月 28 日轮动信号、行业轮动实验",
                    horizon="20 个交易日",
                    invalidated="跌破 55.00 元，登记本次判断失效。",
                    requestedBp=1360,
                    basis="12 月 28 日行业轮动信号转向机械设备。",
                    counter="轮动信号今年只对过一半，同类持仓可能一起回落。",
                    nextReview="20 个交易日后核验，行业信号转弱则提前复核。",
                    intent="建议从 12.0% 提高，等待独立风控检查。",
                ),
            ),
            (
                Seat("A", "A-1", "openai"),
                "14:23:00",
                TeamViewpoint(
                    stance="object",
                    evidence="12 月 28 日主账户、10 月 27 日三季报",
                    horizon="20 个交易日",
                    invalidated="机械设备跑赢大盘 3 个百分点，重审反对意见。",
                    requestedBp=None,
                    basis="12 月 28 日机械设备合计 34%，三只标的同向波动。",
                    counter="三季报中海川精工新增订单增长。",
                    nextReview="机械设备降到 30% 以下，再核对分散效果。",
                    intent="反对加仓，维持原建议 12.0%。",
                ),
            ),
        ),
        ("14:31:00", "不追加。三只同类持仓的风险集中，单只上限也已触发。未生成委托。"),
        ("14:38:00", "保留 C 队的方向判断。到期按同一基准复查，风险拦截与方向对错分别记录。"),
        screen_at="14:20:00",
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
                    evidence="12 月 24 日订单公告",
                    horizon="等下一份一季报，不设交易目标",
                    invalidated="一季报没有确认首期收入，撤回原兑现时间假设。",
                    requestedBp=None,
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
                    evidence="10:33:01 收到的量价记录、v3.1 复盘",
                    horizon="5 个交易日",
                    invalidated="扣费后不超过同一基准，不能采用。",
                    requestedBp=None,
                    basis="10:32 这一分钟成交约为平时的 8 倍。探索样本可检验 5 日延续。",
                    counter="频繁换手会侵蚀收益，探索样本不足以验证。",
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
                    evidence="迟交的复核材料",
                    horizon="下一次登记",
                    invalidated="流动性未通过复核。",
                    requestedBp=None,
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
