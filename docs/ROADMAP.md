# 观潮版本规划索引

从这里查找已经定稿的功能、验收标准、进度和后续建议。版本号相同的历史方案在原文后追加变更记录。

## P1.9.11 · 对照多只股票的同一段日线

[下载与校验](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.11) · [实装记录](releases/v1.0.0-alpha.1.p1.9.11-checks.md) · [试用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/evidence/p19/patch11.md)

本版支持 1 至 5 只股票的区间对照和盘后分时复核。P2 分开核对 B 队两路提醒、三岗交接和个人逐笔记录。交易时钟、服务授权、手机实机与独立的外部邮件送达仍待验证。另见独立的 [P2 回执与逐笔演练](https://github.com/agtaguero/Stock/blob/589659eafb6a9552c22e369b89bca7033c596aef/docs/evidence/p2/receipt-window.md)。

## P1.9.10 · 大字模式缩窗切页

[下载与校验](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.10) · [实装记录](releases/v1.0.0-alpha.1.p1.9.10-checks.md) · [该版使用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.10/docs/evidence/p19/patch10.md)

修复窗口刚缩小时左侧栏仍占用正文的问题。保持双系统同包安装。两路提醒继续使用合成资料，云端适配未开通计费或真实发送。

## P1.9.9 · 两日对照与本人复盘

[两日行情、B 队个人复盘与云端用量](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.9) · [双系统实测](releases/v1.0.0-alpha.1.p1.9.9-checks.md) · [集成进度](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/ROADMAP.md)

同包升级复验。新增 B 队本人决定、估值差、缓存核账、回执配对和试用导航。云端和通知继续采用离线演练。

## P1.9.8 · 首页与按日收盘

[首页行情、沪深收盘表与 B 队提醒延迟](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.8) · [双系统实测](releases/v1.0.0-alpha.1.p1.9.8-checks.md) · [集成进度](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/ROADMAP.md)

同包升级复验。新增手机和邮件逐秒对照、收件顺序及跨年敏感度。云端和通知继续采用离线演练。

## P1.9.7 · 单股状态与盘后核对

[个股快照、盘后分时与昨收核对](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.7) · [双系统实测](releases/v1.0.0-alpha.1.p1.9.7-checks.md) · [集成进度](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/ROADMAP.md)

同包升级复验。新增两路获证时刻、分批成交及撤余对照。云端和通知继续采用离线演练。

## P1.9.6 · 个人首页与消息时效

[首页查价、日线核对与提醒手记](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.6) · [双系统实测](releases/v1.0.0-alpha.1.p1.9.6-checks.md) · [集成进度](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/ROADMAP.md)

两套 Ubuntu 同包升级。可从个人首页手动查价，复核两家前复权。团队、通道和通知演练只处理虚构样本。

## P1.9.5 · 行情跟踪与投研演练

[自选行情、量额核对与分路提醒](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.5) · [双系统实测](releases/v1.0.0-alpha.1.p1.9.5-checks.md) · [集成进度](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/ROADMAP.md)

沿用同一份安装包。自选代码保留在个人库，报价需手动查询。P2 增加分渠道获证、跨日试算与云端回执对照。未接实盘。保留 [P1.9.4](releases/v1.0.0-alpha.1.p1.9.4-checks.md)、[P1.9.3](releases/v1.0.0-alpha.1.p1.9.3-checks.md) 和 [P1.9.2](releases/v1.0.0-alpha.1.p1.9.2-checks.md) 的安装记录。

## P1.9.1 · 沪深行情互核与投研演练

[下载预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.1) · [双系统实测与日线样本](releases/v1.0.0-alpha.1.p1.9.1-checks.md) · [后续规划](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/ROADMAP.md)

桌面可手动查市场分布、前复权与另一服务的历史日线。两套系统分别核对一只股票。独立上游、盘中时效与真实送达尚未验证。并行开展 P0 长时运行与启动复测、云端协议、经理独立判断、手机和邮件跟踪。

## P1.9 · 行情依据和投研演练

[版本下载](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9) · [实测记录](releases/v1.0.0-alpha.1.p1.9-checks.md) · [开发规划](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/ROADMAP.md)

已交付单股行情依据、个人文件时点核对、B 队研究、双渠道测试收件箱和云端固定协议演练。P2 提前验证双份文件、模型回执、团队职责和留出保护。下一步分开核对行情使用范围、独立时钟、真实云端可用额度与收件人授权。正式盘中双路观察仍为 0/5。

## P1.8 · 沪深真实行情

[发布页](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.8)和[开发与验收](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.8/docs/market-quotes-p18.md)记录了新的单股延迟查询路径。[两个历史日线来源的核对方法](market-history-check.md)单列为开发验证。下一步需核实交易所时间戳、交易状态、前收口径及第二路来源的长期使用范围。手动查询不计入正式双源五日比测，当前 0/5 日。

## Ubuntu 桌面与后台

从 [P1.7.1 预览](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.7.1) 起，后续版本持续兼容 Ubuntu 22.04 和 24.04 LTS amd64。以两个系统安装同一个包并通过检查作为[发布条件](ubuntu-releases.md)。提前迁移退役的测试环境，不取消旧系统验证。

## Stock 1.0.0 · P0 离线预览可试用

| 日期 | 版本 | 方案 | 当前状态 |
| --- | --- | --- | --- |
| 2026-12-27 | 1.0.0 | [长期自主投研总纲](plan-1.0.0.md) · [团队与经理培养](teams-1.0.0.md) · [绩效与主账户](allocation-1.0.0.md) | 产品方向和授权已确认，数值待校准，功能待实现。[验收场景](checks-1.0.0.md) · [清单](TODO.md#stock-100) |
| 2026-12-27 | 1.0.0 | [纯 Linux 行情与模拟成交](market-data-1.0.0.md) · [历史数据、时点与采购](data-budget-1.0.0.md) | Electron 与独立后台分工已确认。首年数据预算约 5,000 元，来源待核权、核价和实测。[离线验收](checks-1.0.0.md#market) · [五日比测](checks-1.0.0.md#live) |
| 2026-12-27 | 1.0.0 | [GPT 分工、订阅接入与模型考核](models-1.0.0.md) · [模型用量与月费](model-budget-1.0.0.md) | GPT 主导、C 队独立、优先使用已有订阅。新增模型费目标 100～150 元/月。资格、额度与账单待核。[离线验收](checks-1.0.0.md#models) · [授权试运行](checks-1.0.0.md#model-live) |
| 2026-12-28 | 1.0.0 | [桌面前端定稿](frontend-1.0.0.md) · [原型与画册](design/1.0.0/README.md) · [三条修订](design/1.0.0/revisions.md) | 设计 4.1.1 ＋ R1–R3 已确认。四个工作区、后台入口、视觉和关键路径已记录。[32 项桌面验收](design/1.0.0/acceptance.md)按期复验。[清单](TODO.md#frontend) |
| 2026-12-28 | 1.0.0 | [开发计划](development-1.0.0.md) · [开发智能体分工](development-agents-1.0.0.md) · [验收分配](acceptance-map-1.0.0.md) | 已确认六阶段、四次体验版、1＋3 协作和完整正式版范围。P0 四个方向已合流，已交 [P1 固定输入](evidence/p0/handoff.md)。[进度](TODO.md#delivery) |
| 2026-12-29 | 1.0.0-alpha.1 目标 | [P0 实施与派工](p0-1.0.0.md) · [技术选型与目录](p0-architecture-1.0.0.md) · [验收手册](p0-acceptance-1.0.0.md) | Ubuntu 24.04 amd64 和独立 Linux 后台已有[离线安装包](running.md)。[19 项检查](evidence/p0/README.md#cases)中 11 项完整通过，8 项局部通过。完成[连续 8 小时运行](evidence/p0/performance.md#soak)，[真实来源 0/5 日](evidence/p0/sources.md)。待实体桌面、性能差距复验和发布审查。[五步进度](TODO.md#p0-steps) |

<a id="platforms"></a>

## 桌面平台计划

| 平台 | 时间安排 | 核对重点 |
| --- | --- | --- |
| Ubuntu 桌面 | P0 已验证 Ubuntu 24.04 x86_64（amd64）的[虚拟图形会话](evidence/p0/README.md#platform)，待实体桌面 | [开工基线](p0-1.0.0.md#start)、安装与重开、中文输入、显示缩放、多屏、回看，以及本机和远程两种后台连接 |
| Windows 桌面 | 后续适配 | 安装与更新、原生依赖、快捷键、多屏缩放及同一套看盘路径 |
| macOS 桌面 | 后续适配 | 目标芯片与原生依赖、签名与公证、菜单与快捷键、触控板及同一套看盘路径 |

Windows 和 macOS 的先后与版本节点未定，不作为 P0 交付条件。各平台的[真机验收](p0-acceptance-1.0.0.md#platforms)分别留证。独立 Linux 后台另验无图形环境运行、鉴权和重连，三端共用服务协议。

## 体验版与内部验收

| 阶段 | 可体验的成果 | 计划节点 | 交接与验证 |
| --- | --- | --- | --- |
| [P0](development-1.0.0.md#p0) | 无 AI 看盘、数据中心、时点和回看 | 1.0.0-alpha.1 | [分工](p0-1.0.0.md#schedule) · [验收](p0-acceptance-1.0.0.md#cases) · [发布条件](p0-acceptance-1.0.0.md#release) |
| [P1](development-1.0.0.md#p1) | 单队自主研究，能授权、暂停、恢复与核账 | 内部演示 | [分工](development-agents-1.0.0.md#p1) · [验收](acceptance-map-1.0.0.md#p1) |
| [P2](development-1.0.0.md#p2) | 多队独立封存、量化复现、受控研究工具 | 1.0.0-alpha.2 | [分工](development-agents-1.0.0.md#p2) · [验收](acceptance-map-1.0.0.md#p2) |
| [P3](development-1.0.0.md#p3) | 独立模拟账户、固定配置主账户和对照 | 1.0.0-beta.1 | [分工](development-agents-1.0.0.md#p3) · [验收](acceptance-map-1.0.0.md#p3) |
| [P4](development-1.0.0.md#p4) | 独立考核、总监调权与贡献复核 | 内部演示 | [分工](development-agents-1.0.0.md#p4) · [验收](acceptance-map-1.0.0.md#p4) |
| [P5](development-1.0.0.md#p5) | 长期运行、团队演进、月度回顾和恢复 | 1.0.0-rc.1 | [分工](development-agents-1.0.0.md#p5) · [验收](acceptance-map-1.0.0.md#p5) |

这些版本号标记计划节点，尚无对应的发布或标签。行情比测、模型试运行与真实时间前瞻模拟分别从 P0、P1、P3 具备条件时启动，见[真实验证安排](development-1.0.0.md#live)。RC 后另核[正式发布条件](development-1.0.0.md#release)。团队长期资格按实际证据积累。
