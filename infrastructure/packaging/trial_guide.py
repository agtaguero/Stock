"""Render an offline contents page from an explicit allowlist of packaged exercises."""

import base64
import hashlib
import re
from html import escape
from pathlib import Path

FILENAME = "00-START.html"
TEMPLATE = Path(__file__).with_name("trial-guide.html")
GROUPS = {
    "notice": "提醒与送达",
    "team": "团队与量化",
    "model": "云端模型",
    "account": "模拟账户",
    "data": "行情核对",
    "performance": "桌面性能",
}
# Keep titles task-oriented. Never derive a destination by scanning a user's directory.
PAGES = (
    (
        "notice",
        "notices",
        "第一条提醒什么时候到",
        "把两路都开改成只订阅邮件，比较等一分钟后的首条候选卖一。",
        "先用内置样例",
    ),
    (
        "notice",
        "background",
        "消息晚到，还是证明晚到",
        "选「送达还是获证」，先加 5 秒，再减 1 秒。换到「回执配对」检查凭证先到的情况。",
        "关窗与重连",
    ),
    (
        "notice",
        "channel-paths",
        "看见提醒后做了什么",
        "打开「看后决定」，一次选入四份表。换到「拆开估值差」，只用计划与盘口。",
        "样例 12、13、23、26",
    ),
    (
        "notice",
        "transport",
        "邮件受理后算送达吗",
        "比较服务受理、未知和送达。可以把虚构邮件保存为 EML，查看内容。",
        "仅保存到本机",
    ),
    (
        "team",
        "cohort",
        "20 份计划还剩几次机会",
        "从原队切到等 1、5、15、30 分钟。把错过的计划也留在总数里。",
        "样例 12、13",
    ),
    (
        "team",
        "year-review",
        "一年的结论稳不稳",
        "依次选 Q01、Q02、Q03 和 REF。再剔除一季或调整费用，检查结论。",
        "样例 15 至 18",
    ),
    (
        "team",
        "tied-sample",
        "同分时谁排在前面",
        "比较同分入选顺序和迟到修订。换一个观察时间，查看当时能读到的版本。",
        "样例 22",
    ),
    (
        "team",
        "team-deadline",
        "总监晚了一秒",
        "逐步查看三个团队提交的模拟回执，把总监复核移到截止时刻之后。",
        "团队与复核期限",
    ),
    (
        "team",
        "lab",
        "同一结果能复验吗",
        "核对两组资料的覆盖，检查配对成绩、重复提交和留出记录恢复。",
        "共同样本与留出",
    ),
    (
        "model",
        "cloud-trial",
        "两种岗位预留够用吗",
        "从第 8 天走到第 9 天，再看第 14 天。也可选「缓存用量」核对一次回执。",
        "样例 25",
    ),
    (
        "model",
        "benchmark",
        "给三家模型出同一道题",
        "在同一时点核对所有到期题和能配对的题，检查迟到、失败和缺席。",
        "样例 21",
    ),
    (
        "account",
        "execution",
        "能买多少，何时能卖",
        "切换三档虚拟本金。逐项核对已成交的股数、冻结、可卖和撤销。",
        "10、20、30 万元",
    ),
    (
        "account",
        "shared-book",
        "两只股票共用一份余额",
        "看第一笔委托冻结现金后，另一笔还剩多少。再试撤销和延迟。",
        "共享账户",
    ),
    (
        "account",
        "overnight",
        "跨过节假日之后",
        "把时间移到下一开市日，核对未成交部分、重新连接和可卖数量。",
        "跨日复盘",
    ),
    (
        "account",
        "quarter",
        "扣完费用还剩多少",
        "查看四队、基准与项目开销。没有本人记录时个人结果留空。",
        "日结与开销模板",
    ),
    (
        "data",
        "book",
        "报价当时看得见吗",
        "选「试用迟到证明」，把观察时刻调到 09:31:30。晚收到的价不会提前出现。",
        "样例 11",
    ),
    (
        "data",
        "five-minute",
        "五分钟线缺了哪一段",
        "核对时段是否连续。可自行选择有权使用的文件，空表只提供字段。",
        "五分钟模板",
    ),
    (
        "performance",
        "performance",
        "两轮长测，哪一项更快",
        "选原生或页内输入，再切换轮次。一起看切股、末页查询、长间隔与空闲内存。",
        "P1.8 与 P1.9 初版",
    ),
)
SAMPLES = (
    "原始日线",
    "另一种日线格式",
    "第三种日线格式",
    "更新行",
    "图表",
    "利润表",
    "万元口径",
    "昨收参考",
    "整表对照",
    "报价与时点",
    "盘口与送达",
    "模拟计划",
    "逐笔观察",
    "盘中时效",
    "候选 Q01",
    "候选 Q02",
    "候选 Q03",
    "对照 REF",
    "补回执前",
    "补回执后",
    "云端同题",
    "同分与修订",
    "查看手记",
    "两路同查",
    "首批试运行",
    "看后决定",
)
TEMPLATES = {
    "template-only.csv": "日线",
    "disclosure-template.csv": "利润表",
    "quarter-accounts-template.csv": "日结",
    "quarter-costs-template.csv": "开销",
    "five-minute-template.csv": "五分钟原价",
    "daily-proof-template.csv": "日线前收",
}


def destination(slug: str) -> str:
    return (
        ("Stock-P1.9-" if slug in {"five-minute", "performance"} else "Stock-P2-") + slug + ".html"
    )


def build(version: str, assets: set[str], samples: set[str]) -> str:
    if not re.fullmatch(r"[0-9a-z.-]+", version):
        raise ValueError("Unknown preview version")
    expected = {
        x for x in assets if x.startswith(("Stock-P2-", "Stock-P1.9-")) and x.endswith(".html")
    }
    linked = {destination(row[1]) for row in PAGES}
    if expected != linked or len(linked) != len(PAGES):
        raise ValueError("Missing or duplicated offline destination")
    files = sorted(samples - TEMPLATES.keys())
    if (
        not samples.issuperset(TEMPLATES)
        or len(files) != len(SAMPLES)
        or any(
            not re.fullmatch(f"{n:02d}-fictional-[a-zA-Z0-9-]+[.]csv", file)
            for n, file in enumerate(files, 1)
        )
    ):
        raise ValueError("Invalid fictional examples or templates")
    controls = []
    for group, label in {"all": "全部", **GROUPS}.items():
        total = sum(1 for row in PAGES if group == "all" or row[0] == group)
        controls.append(
            f'<label><input type="radio" name="group" value="{group}"{" checked" if group == "all" else ""}><span>{escape(label)} <small>{total}</small></span></label>'
        )
    cards = []
    for group, slug, title, tip, caption in PAGES:
        cards.append(
            f'<a class="item" data-group="{group}" href="{destination(slug)}"><span class="badge">{GROUPS[group]}</span><h3>{escape(title)}</h3><p>{escape(tip)}</p><span class="meta">{escape(caption)} <span aria-hidden="true">→</span></span></a>'
        )
    links = [
        f'<a download href="examples/{file}"><b>{file[:2]}</b> {escape(title)}</a>'
        for file, title in zip(files, SAMPLES, strict=True)
    ]
    blanks = [
        f'<a download href="examples/{file}">{escape(title)}</a>'
        for file, title in TEMPLATES.items()
    ]
    if not TEMPLATE.is_file() or TEMPLATE.resolve() != TEMPLATE.absolute():
        raise ValueError("Expected guide template")
    source = TEMPLATE.read_text(encoding="utf-8")
    for field, value in {
        "VERSION": version,
        "PAGES": str(len(PAGES)),
        "COUNT": str(len(files)),
        "FILTERS": "\n".join(controls),
        "CARDS": "\n".join(cards),
        "FILES": "\n".join(links),
        "TEMPLATES": "\n".join(blanks),
        "RULES": "\n".join(
            f'.catalog:has(input[value="{g}"]:checked) .item:not([data-group="{g}"]){{display:none}}'
            for g in GROUPS
        ),
    }.items():
        if "@" + field + "@" not in source:
            raise ValueError("Missing trial guide field")
        source = source.replace("@" + field + "@", value)
    (css,) = re.findall(r"<style>(.*?)</style>", source, re.S)
    digest = base64.b64encode(hashlib.sha256(css.encode()).digest()).decode()
    return source.replace("@STYLE@", digest)
