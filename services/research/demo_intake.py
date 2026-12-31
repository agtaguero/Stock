"""Fictitious dispatch ledger, loaded only when the user opens the origin sheet."""

from datetime import date
from functools import cache

from packages.contracts.intake import (
    HoldGroup,
    HoldWindow,
    IntakeChecks,
    IntakeDecision,
    IntakeNote,
    IntakeTask,
)

from .intake import IntakeArchive

# A lead may join an older question without consuming a new investigation.
_MORNING = (
    ("QH", "青禾制造", "订单兑现几成"),
    ("NP", "南埔航运", "成本能降多少"),
    ("SY", "松云材料", "提价传得下去吗"),
    ("BS", "白杉光学", "镜头交付是否恢复"),
    ("HY", "衡岳仪器", "新机型能否按期验收"),
    ("BY", "北榆食品", "原料采购价是否稳定"),
)


@cache
def archive() -> IntakeArchive:
    tasks = {
        key: IntakeTask(
            key=key,
            company=c,
            question=q,
            at="09:30:00",
            kind="morning",
            trigger=None,
            previous=None,
        )
        for key, c, q in _MORNING
    }
    notes: list[IntakeNote] = []

    def add(
        key: str,
        company: str,
        happened: str,
        received: str,
        source: str,
        original: str,
        decision: IntakeDecision,
    ) -> None:
        notes.append(
            IntakeNote(
                key=key,
                company=company,
                happened=happened,
                received=received,
                source=source,
                original=original,
                decision=decision,
            )
        )

    def merge(
        key: str,
        topic: str,
        happened: str,
        received: str,
        source: str,
        original: str,
        delta: str,
        owner: str,
        follow: str,
    ) -> None:
        add(
            key,
            tasks[topic].company,
            happened,
            received,
            source,
            original,
            IntakeDecision(
                at=received,
                action="join",
                judge="同题归并规则 1.0",
                reason=delta,
                topic=topic,
                owner=owner,
                nextStep=follow,
                expires="12 月 30 日收盘复核",
                estimateFen=0,
                checks=None,
            ),
        )

    def hold(
        key: str,
        company: str,
        happened: str,
        received: str,
        source: str,
        original: str,
        missing: str,
        owner: str,
        follow: str,
        group: HoldGroup,
        due: date,
    ) -> None:
        add(
            key,
            company,
            happened,
            received,
            source,
            original,
            IntakeDecision(
                at=received,
                action="hold",
                judge="立题规则 1.0",
                reason=missing,
                topic=None,
                owner=owner,
                nextStep=follow,
                expires=f"{due.month} 月 {due.day} 日收盘失效",
                observation=HoldWindow(group=group, due=due),
                estimateFen=0,
                checks=None,
            ),
        )

    def open_case(
        key: str,
        topic: str,
        company: str,
        happened: str,
        received: str,
        decided: str,
        source: str,
        original: str,
        question: str,
        why: str,
        owner: str,
        follow: str,
        deadline: str,
        fen: int,
        proof: tuple[str, str, str, str],
    ) -> None:
        tasks[topic] = IntakeTask(
            key=topic,
            company=company,
            question=question,
            at=decided,
            kind="open",
            trigger=key,
            previous=None,
        )
        add(
            key,
            company,
            happened,
            received,
            source,
            original,
            IntakeDecision(
                at=decided,
                action="open",
                judge="总监 · 立题规则 1.0",
                reason=why,
                topic=topic,
                owner=owner,
                nextStep=follow,
                expires=deadline,
                estimateFen=fen,
                checks=IntakeChecks(
                    sources=proof[0], distinct=proof[1], test=proof[2], resources=proof[3]
                ),
            ),
        )

    merge(
        "L01",
        "QH",
        "09:31:00",
        "09:31:04",
        "资料目录",
        "股东大会资料仅有目录，未获正文。",
        "补记可见范围，目录不证明订单兑现。",
        "A 队",
        "等获准公开的履约数字。",
    )
    merge(
        "L02",
        "NP",
        "09:36:10",
        "09:36:12",
        "运价周报",
        "沿海短线运价更新。",
        "短线价格进入旧成本表，长线待补。",
        "A 队",
        "核对长短线路占比。",
    )
    open_case(
        "L03",
        "SF",
        "朔屿风能",
        "09:39:01",
        "09:39:04",
        "09:39:08",
        "招标目录",
        "新一期风场项目列入候选名单。",
        "候选能否转成订单",
        "投标窗口本周结束。",
        "A 队",
        "核对中标与签约进度。",
        "12 月 31 日",
        35,
        (
            "项目公示和投标名单可查，均未签约。",
            "旧课题看已签项目。",
            "到期核对合同清单。",
            "查两份公示即可。",
        ),
    )
    hold(
        "L04",
        "璞石光电",
        "09:44:12",
        "09:44:15",
        "媒体摘要",
        "两篇报道提到同一家新客户。",
        "缺独立来源。两条消息为同一转载。",
        "A 队",
        "等客户或公司披露。",
        "来源不足",
        date(2026, 12, 31),
    )
    open_case(
        "L05",
        "HC",
        "海川精工",
        "09:51:32",
        "09:51:34",
        "09:51:39",
        "产销简报",
        "轴承交货周期连续两月缩短。",
        "产能是否仍吃紧",
        "月末有下一次交货记录。",
        "A、C 队",
        "核对库存与排班。",
        "12 月 31 日",
        45,
        (
            "交货台账及客户收货表可对。",
            "旧题只研究原材料。",
            "比较下一批交货天数。",
            "可沿用月度核对表。",
        ),
    )
    merge(
        "L06",
        "SY",
        "10:02:10",
        "10:02:13",
        "渠道调查",
        "下游第一轮报价尚未确认。",
        "更新提价跟踪表，未见成交价。",
        "A 队",
        "等下一批订单。",
    )
    hold(
        "L07",
        "槿阳电气",
        "10:11:00",
        "10:11:06",
        "行业访谈",
        "新设备试用反响较好。",
        "缺可验证数字及独立来源。",
        "C 队",
        "等验收单和使用小时数。",
        "难以验证",
        date(2027, 1, 8),
    )
    merge(
        "L08",
        "QH",
        "10:28:12",
        "10:28:13",
        "物流月报",
        "装配线发货排期整体顺延。",
        "新增行业交付压力，未匹配到单家公司。",
        "A 队",
        "只作行业参照，等待签收。",
    )
    open_case(
        "L09",
        "CY",
        "澄远动力",
        "10:33:00",
        "10:33:01",
        "10:33:05",
        "量价扫描",
        "10:32 这一分钟成交 5,642 手，过去 20 日同分钟平均 700 手。",
        "放量能持续吗",
        "当天就能核验，晚几天会错过盘中变化。",
        "A、B 队",
        "A 队查订单何时变成收入。B 队验证相似放量扣费后是否有效。",
        "今天 16:20 前复核",
        300,
        (
            "逐笔成交核实放量。12 月 24 日公告第 2 页核实合同。两件事之间的因果关系待证。",
            "上次 10 月 29 日研究毛利，问题不同。",
            "2023 至 2025 年有 164 次相似放量，仍需剔除重叠和已见样本。",
            "预估 3.00 元，立题前余 14.20 元。未调用模型。",
        ),
    )
    merge(
        "L10",
        "CY",
        "10:34:07",
        "10:34:08",
        "大单监控",
        "大单占比 38%，平时 22%。",
        "新增成交结构，单项占比不能推断买方身份。",
        "B 队",
        "比较后续占比。",
    )
    hold(
        "L11",
        "霁原矿业",
        "10:37:18",
        "10:37:22",
        "行业简讯",
        "传闻矿区恢复生产。",
        "缺独立来源。只有一份转述。",
        "A 队",
        "等开工登记。",
        "来源不足",
        date(2026, 12, 31),
    )
    merge(
        "L12",
        "CY",
        "10:41:00",
        "10:41:02",
        "涨幅榜",
        "涨幅进入前 50。",
        "新增横向排名，仍来自同一时段的价格。",
        "B 队",
        "比较行业同期涨幅。",
    )
    merge(
        "L13",
        "HC",
        "10:45:00",
        "10:45:03",
        "库存表",
        "产成品库存周转变快。",
        "增加库存变化，需求仍待核。",
        "A 队",
        "对照在手订单。",
    )
    open_case(
        "L14",
        "LT",
        "临汀软件",
        "10:52:11",
        "10:52:12",
        "10:52:15",
        "项目公示",
        "工业软件项目进入验收期。",
        "验收会确认多少收入",
        "本周有验收节点。",
        "A 队",
        "核对验收和收入确认是否同一时点。",
        "12 月 31 日",
        50,
        (
            "合同摘要与项目公示分别可查。",
            "上次只统计项目数。",
            "按签收单核对日期。",
            "已有可复用的对照表。",
        ),
    )
    merge(
        "L15",
        "CY",
        "11:02:00",
        "11:02:01",
        "成交额榜",
        "成交额进入前 100。",
        "新增成交额排名，与放量相关，不能当独立来源。",
        "B 队",
        "检查高换手样本。",
    )
    merge(
        "L16",
        "NP",
        "11:12:05",
        "11:12:06",
        "燃料报价",
        "港口燃料报价小幅下降。",
        "补充燃料成本，采购价未定。",
        "A 队",
        "核对长协比例。",
    )
    hold(
        "L17",
        "鹤汀医械",
        "11:21:01",
        "11:21:03",
        "路演记录",
        "新品计划近期送样。",
        "缺可验证期限。",
        "A 队",
        "等试用时间表。",
        "难以验证",
        date(2027, 1, 8),
    )
    merge(
        "L18",
        "QH",
        "11:27:00",
        "11:27:02",
        "下游排期",
        "客户验收窗口移至月底。",
        "增加潜在延期，待核清供应商是否匹配。",
        "A 队",
        "查正式签收。",
    )
    merge(
        "L19",
        "HC",
        "13:02:05",
        "13:02:06",
        "供应商调查",
        "新一批原料已送达。",
        "补一项到料进度。",
        "C 队",
        "独立核验加工进度。",
    )
    tasks["YZ"] = IntakeTask(
        key="YZ",
        company="远舟医药",
        question="新规格是否恢复供货",
        at="13:08:09",
        kind="wake",
        trigger="L20",
        previous="11 月 18 日 · A 队封存　缺新规格批次，暂放至登记更新。",
    )
    merge(
        "L20",
        "YZ",
        "13:08:07",
        "13:08:09",
        "批次登记",
        "新增一批新规格制剂登记。",
        "达到旧课题的唤醒条件。登记不能证明已经发货。",
        "A 队",
        "明天核对出库记录。",
    )
    merge(
        "L21",
        "SY",
        "13:12:35",
        "13:12:38",
        "采购清单",
        "两种功能薄膜列入新一轮询价。",
        "补充询价范围，没有成交价。",
        "A 队",
        "跟进签单价格。",
    )
    merge(
        "L22",
        "CY",
        "13:25:32",
        "13:25:33",
        "量价扫描",
        "盘中新高 35.82 元。",
        "价格刷新当日高点，尚需核对成交量。",
        "B 队",
        "对照放量后的持续时间。",
    )
    open_case(
        "L23",
        "YQ",
        "云桥电力",
        "13:33:04",
        "13:33:05",
        "13:33:08",
        "调度简报",
        "两座小型水电站调整检修时间。",
        "检修影响多大",
        "本周可核实停机小时。",
        "A 队",
        "核对停机规模与机组占比。",
        "12 月 30 日",
        30,
        ("站点公告与调度表均可核。", "旧事只看水位。", "按台时计算影响。", "只查两座电站。"),
    )
    hold(
        "L24",
        "砚川化工",
        "13:46:11",
        "13:46:12",
        "价格日报",
        "一个小品种报价走高。",
        "缺资源依据。品种占比很低。",
        "C 队",
        "占比提高再复核。",
        "投入过高",
        date(2027, 1, 8),
    )
    hold(
        "L25",
        "墨池软件",
        "13:57:05",
        "13:57:08",
        "项目预告",
        "一期项目拟启动。",
        "缺独立来源。只有招募方预告。",
        "A 队",
        "查预算公示。",
        "来源不足",
        date(2026, 12, 31),
    )
    merge(
        "L26",
        "CY",
        "14:02:00",
        "14:02:01",
        "大单监控",
        "大单占比回落。",
        "为上午的大单占比增加反向证据。",
        "B 队",
        "核对回落后的成交。",
    )
    merge(
        "L27",
        "QH",
        "14:12:20",
        "14:12:21",
        "行业月表",
        "行业交付周期比上月长。",
        "行业月表支持延期风险，不能替代公司履约公告。",
        "A 队",
        "等公开签收资料。",
    )
    hold(
        "L28",
        "溯光半导",
        "14:22:00",
        "14:22:05",
        "调研摘要",
        "某项测试可能过关。",
        "缺可验证指标及独立来源。",
        "D 队",
        "等待测试报告。",
        "难以验证",
        date(2027, 1, 8),
    )
    merge(
        "L29",
        "NP",
        "14:37:21",
        "14:37:24",
        "航班排期",
        "新增一班近海短线。",
        "增加航次数据，装载率待验。",
        "A 队",
        "复核单箱成本。",
    )
    hold(
        "L30",
        "晨屿科技",
        "14:40:01",
        "14:40:07",
        "行业综述",
        "提到一款旧传感器。",
        "缺信息增量。沿用年中指标。",
        "C 队",
        "等新版技术规格。",
        "重复信息",
        date(2027, 1, 8),
    )
    merge(
        "L31",
        "CY",
        "15:00:00",
        "15:02:00",
        "收盘统计",
        "全天成交 255,136 手，过去 20 日平均 195,967.3 手。",
        "全天与同分钟各有参照，不能互相替代。",
        "B 队",
        "按固定规则验算扣费后表现。",
    )
    return IntakeArchive(tuple(notes), tuple(tasks.values()))
