"""One monthly exercise. A later finding cannot change selection or issue an order."""

from datetime import date, datetime, time

from packages.contracts.intake import (
    AuditFinding,
    AuditRow,
    HoldGroup,
    HoldWindow,
    IntakeAudit,
    IntakeNote,
)
from services.market.instruments import DEMO_DAY, SHANGHAI

from .sampling import RULE, Candidate, DrawRule


def _stamp(day: int, hour: int, minute: int) -> datetime:
    return datetime(2026, 12, day, hour, minute, tzinfo=SHANGHAI)


_PLAN = DrawRule(_stamp(1, 8, 0), "desk-202612-v1", _stamp(29, 16, 30))
_REPORT = _stamp(29, 16, 45)


def _item(
    key: str, name: str, day: int, end: int, group: HoldGroup, source: str, text: str, reason: str
) -> AuditRow:
    return AuditRow(
        key=key,
        company=name,
        filed=_stamp(day, 14, 40),
        source=source,
        original=text,
        judge="立题规则 1.0",
        reason=reason,
        observation=HoldWindow(group=group, due=date(2026, 12, end)),
        finding=None,
    )


# fmt: off
_FILES=(
    _item("H01","砾海材料",3,11,"来源不足","行业简报","试产线即将投料。","只有一篇转述，未见开工表。"),
    _item("H02","清原器械",4,11,"来源不足","行业访谈","一批仪器已发往海外。","仅见供应商访谈。"),
    _item("H03","含山工业",7,14,"难以验证","项目快讯","预计产能很快改善。","未说明改善幅度。"),
    _item("H04","梧溪药业",8,15,"重复信息","药品登记","同一规格出现第二条登记。","登记号相同。"),
    _item("H05","亭洲机械",9,16,"投入过高","零件目录","附件有一次小幅改款。","需逐一核对上百项改动。"),
    _item("H06","澜川仪表",10,17,"难以验证","调研记录","良品率有望改善。","未列改善基期。"),
    _item("H07","江林光电",11,18,"来源不足","地方报道","新厂设备已陆续入场。","未见厂商签收。"),
    _item("H08","苍石陶瓷",14,21,"重复信息","项目目录","三期项目再次公示。","沿用旧编号，暂按重复处理。"),
    _item("H09","常沅电气",15,22,"投入过高","客户名单","新增一批小客户。","逐户查证超出当日资源。"),
    _item("H10","柳沙建材",16,23,"来源不足","市场周报","两个地区可能调价。","只有一家报价机构。"),
    _item("H11","云北电子",17,24,"难以验证","技术简讯","新封装可延长寿命。","样本时长不明。"),
    _item("H12","黎川食品",18,25,"重复信息","检测通报","第二批样品送检。","报告抬头与首批一致。"),
    _item("H13","千岚工业",21,28,"来源不足","渠道纪要","新增一笔外销订单。","未见合同公告。"),
    _item("H14","北川软件",22,29,"难以验证","验收纪要","新版本响应更快。","未列测试负荷。"),
    _item("H15","海汀仪器",23,30,"来源不足","调研消息","新客户拟试用设备。","尚无客户反馈。"),
    _item("H16","蒲林制造",24,31,"投入过高","供应商清单","多家供应商改名。","逐项核对需另调档案。"),
)
# fmt: on


def _candidate(key: str, filed: datetime, window: HoldWindow) -> Candidate:
    return Candidate(
        key, window.group, filed, datetime.combine(window.due, time(15), tzinfo=SHANGHAI)
    )


def review(today: list[IntakeNote], at: str) -> IntakeAudit | None:
    now = datetime.combine(DEMO_DAY, time.fromisoformat(at), tzinfo=SHANGHAI)
    if now < _PLAN.cutoff:
        return None
    pool = {n.key: n for n in _FILES}
    candidates = [_candidate(n.key, n.filed, n.observation) for n in _FILES]
    for item in today:
        d = item.decision
        if d and d.observation:
            filed = datetime.combine(DEMO_DAY, time.fromisoformat(d.at), tzinfo=SHANGHAI)
            candidates.append(_candidate(item.key, filed, d.observation))
            pool[item.key] = AuditRow(
                key=item.key,
                company=item.company,
                filed=filed,
                source=item.source,
                original=item.original,
                judge=d.judge,
                reason=d.reason,
                observation=d.observation,
                finding=None,
            )
    draw = _PLAN.draw(tuple(candidates))
    rows = [pool[key] for key in draw.selected]
    reported = None
    if now >= _REPORT:
        findings = _findings()
        rows = [n.model_copy(update={"finding": findings[n.key]}) for n in rows]
        reported = _REPORT.strftime("%H:%M:%S")
    return IntakeAudit(
        frozen=_PLAN.frozen,
        draw=_PLAN.cutoff.strftime("%H:%M:%S"),
        rule=RULE,
        seed=_PLAN.seed,
        counts=list(draw.counts),
        selected=rows,
        reported=reported,
    )


def _findings() -> dict[str, AuditFinding]:
    # A later price move plays no part in the finding. A miss requires
    # evidence that could already have been located on the original date.
    return {
        "H03": AuditFinding(
            state="kept",
            evidence="观察期内仍未给出产能口径和目标。",
            nextStep="出现明确投产指标再复核。",
        ),
        "H13": AuditFinding(
            state="missed",
            evidence="12 月 21 日上午的获准公告已列外销合同，当时只查了渠道纪要。",
            nextStep="按合同编号查同日公告，再判来源是否不足。",
        ),
        "H04": AuditFinding(
            state="kept", evidence="两条登记的批号、日期和规格一致。", nextStep="沿用去重规则。"
        ),
        "H09": AuditFinding(
            state="kept",
            evidence="抽查后仍需逐户核实，预算不足。",
            nextStep="先汇总同一地区的小客户。",
        ),
        "H06": AuditFinding(
            state="kept", evidence="到期未公布对比基期。", nextStep="等同口径月报。"
        ),
        "H02": AuditFinding(
            state="unknown",
            evidence="尚未取得对应批次签收证明。",
            nextStep="保留未决状态，不作对错判断。",
        ),
        "H12": AuditFinding(
            state="missed",
            evidence="12 月 18 日原文附表已有独立批号，当时只核对了抬头。",
            nextStep="先比对批号与规格，再合并同题。",
        ),
        "H05": AuditFinding(
            state="kept",
            evidence="目录变化不涉及主要零件，逐项核对成本仍高。",
            nextStep="主要零件变更再查。",
        ),
        "H11": AuditFinding(
            state="unknown",
            evidence="样品时长仍不明确，缺对照组记录。",
            nextStep="等完整报告，暂不裁定。",
        ),
        "H07": AuditFinding(
            state="kept",
            evidence="12 月 16 日才有签收记录，放下时无法验证。",
            nextStep="录入后续记录，保留原判断。",
        ),
    }
