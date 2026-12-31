# 观潮版本规划索引

从这里查找已经定稿的功能、验收标准、进度和后续建议。版本号相同的历史方案在原文后追加变更记录。

## P1.9 · 行情依据与个人投研预览

**P2 经理任期**　[三段合成任期](evidence/p2/terms.md)按原账衔接，保留回撤、未决判断与未成交委托。下一步扩展到多标的估值与缺价，不据此换任。

[开始试用](evidence/p19/README.md) · [下载验证、回退与已知问题](evidence/p19/installed.md) · [模型与六例样本](pilot-research-p19.md) · [真实行情的可用范围](market-quotes-p19.md) · [双系统发布要求](ubuntu-releases.md)

已完成合成研究与通知的本机联调，提前交付按时点复查、分渠道回执和只读历史。P2 的团队隔离、封存后复算、只读算子与配额采用固定样例。生产通道、真实收件人和独立盘中数据仍未开通。P0 按[两条文件路径](../tests/performance/inputs-p19.md)独立验证，发布与长期观测分开记录。

**行情价格**　开发版可按需[对照原价与前复权日线](market-quotes-p19.md#basis)，也可[用本机已保存版本和自有因子复算](evidence/p2/quote-archive.md)。文件状态和前收单列。公司行为与调价因子的当时可见版本、交易所昨收和独立盘中来源仍待落实。

**P0 性能**　[后台与独立复算](evidence/p19/startup.md)在另一组运行器复验，固定样例的子进程在两轮内共 80 对均更快。继续单独检查打包后启动、首开额外等待和长时间操作。

**P2 基础验证**　[三组可复现实验](evidence/p2/README.md)覆盖合并行情请求和接管、按共同题配对模型结果、同一方法谱系并发领取最终留出与提交中断恢复。已保存离线单页与机器可读汇总。后续补跨日持久化、有效许可和真实环境复核。

**P2 团队目标**　[总监复核](evidence/p2/director.md)新增 20 条合成记录，分开检验主动维持、沿用有效期内的版本与冻结。初步复算单股、行业及总仓位上限。长期资格、实际调配与执行仍需分别验证。

**P2 样本复核**　[放量延续 v3.3](evidence/p2/blind.md)按模拟日历分开记录已收录、到期和有效进度。v3.2 保留旧样本重叠日及跨策略入场时点，未据此修改历史成绩或授予配置资格。

**跨日复验**　[P2 的二十日演练](evidence/p2/month.md)记录时点、缺席、转述与总监观察。已用两个连接同时重试及子进程提交后中断复验。下一步分开核对授权、在途请求和实际通知服务的恢复。

**手机与邮件**　开发版把[固定消息预览](evidence/p2/notices-page.md#desktop)接到实际测试收件记录。取消后重订不会重新显示旧消息。真实投递、锁屏、身份核验、独立风险与退出事件待验证。

**2027-01-01**　[第 10 日部分成交](evidence/p2/journey.md)按两日各自的测试回执复算 20 日模拟净值。手机结果未知时保留待核项，邮件已送达才可用于延迟对照。受控回放不增加真实前瞻天数。

开发版在「投研演练」提供[只读月报](evidence/p2/journey.md#desktop)。可以检查每个交易日的收盘值和两笔委托的送达依据。个人手记、同风险对照和真实费用需要独立记录，当前不估算个人增量。

**云端恢复**　[流式回执与模拟账单](evidence/p2/recovery.md)已复核两种聊天流及三条通道的跨月中断。真实执行资格、服务商受理记录、真实用量和扣费边界待另行验证。

**开发版新增**　[桌面双文件核对](evidence/p2/audit.md)与[模拟成交条件](evidence/p2/execution.md)分别验证证据与可执行性。个人 CSV 不进入模拟程序。后者只读虚构逐笔记录，独立核对冻结、价格、容量、费用和下一开市日可卖量。开盘撮合、跨单账务和真实时间观察留待后续验收。

**第二轮交叉复核**　新增[双文件行情时点](evidence/p2/audit.md)、[B 队滚动开发评估](evidence/p2/forward.md)与[双渠道提醒](evidence/p2/notices-page.md)。先分别复核无授权、缺少有效证据和恢复时的行为。保留两个策略版本，不以较高点估计替代独立验证。

云端模型的[套餐协议验证](evidence/p2/subscription.md)与常规 API 回放分开。仅有登录身份、正文片段或本机许可都不足以在远程后台采纳结果。

首个试点选 B 队，验证从冻结研究依据到收到提醒后能否复核同一次模拟决策。下列为工作顺序，发布标签以实际验收为准。[范围与验收](team-following.md) · [任务状态](TODO.md#pilot)

| 阶段 | 本阶段要交付的能力 |
| --- | --- |
| P1.9 | 并行核实行情时点与许可、复测 P0 性能、校验云端模型离线协议、准备 B 队研究样本及手机与邮件测试回执。 |
| P1.10 | 历史数据版本与时点查询、后台恢复、通知记录及分渠道重试。 |
| P2 | B 队先完成可复现的研究，再加入 A、C、D 和总监。可单独关注团队和主模拟组合。 |
| P3 | 三档本金分别撮合。分清计划、委托、成交和撤单。对照团队原始模拟、提醒后延迟模拟和个人自记结果。 |
| P4–P5 | 独立考核策略、总监和项目新增开销，验证撤权、离线补发、跨月恢复及两版 Ubuntu。 |

## P1.8 · 个人查询沪深延迟行情

[手动查询真实行情](evidence/p18/README.md)采用免费匿名接口，支持沪深股票代码、收藏、最新价格与最近最多 30 条日线。独立显示数据日期和接收时间，提示过期、限流和降级。回看、提醒、模型与模拟账户继续使用原来的独立输入。Ubuntu 22.04 与 24.04 继续同包验证。

[本轮的来源与边界](market-quotes-p18.md)允许先查看单只股票。下一步优先补足可核验的成交时刻、交易状态、昨收和复权口径。再验证两路来源的独立性、可用范围和采样许可。逐秒全市场、五档、连续五个交易日比测与模拟撮合分别验收，当前正式观察仍为 0/5 日。

[额外历史核对](market-history-check.md)只比较共同覆盖的过去日期，不作为实时来源接入或正式观察。

## P1.7.1 · Ubuntu 兼容补丁

[Ubuntu 22.04 与 24.04 LTS](evidence/p17/ubuntu-22.md) 使用相同的 amd64 构建，兼容补丁标签为 `v1.0.0-alpha.1.p1.7.1`。保持 P1.7 的功能范围。后续预览与正式版均须[通过两版 Ubuntu 同包测试再发布](ubuntu-releases.md)。[独立 22.04 虚拟机](../tests/platform/README.md)复测已安装程序，记录系统版本和两份文件的摘要。依赖和构建机更新后重新验证。实体显卡、物理多屏、中文输入法和默认桌面会话仍须在目标电脑复核。

## Stock 1.0.0 · P1.7 日线预览

[两份历史摘录对照](evidence/p17/precision.md)保留单位不明与零额。现场验收仍须核实完整价量口径与来源资格。[两种大小的本机模型给出相同选择](evidence/p17/agreement.md)时，仍有共同误选和共同漏选。继续保留本机名称与唯一性核对。

[P0 与 P1.7 同机复测](evidence/p17/ubuntu.md)覆盖两种负载。后台重新启动后更早收到首笔正确报价，正常换尺的渲染主线程运行时间下降。长测同机仍有[慢响应与长间隔](evidence/p17/playback.md)，真实显示器的帧率和实盘链路待测。

[八小时长测](evidence/p17/endurance.md)按原计划跑完 480 轮。单窗空闲内存中位数增加 110.33 MiB。另做的[两组八小时对照](evidence/p17/paired.md)中，自动传入文件一组增加 89.28 MiB，测试页内构造文件一组减少 8.84 MiB。后续分开复测两种路径，原生选文件尚待实机核验。保留[进程拆分](evidence/p17/footprint.md)、[选择文件对照](evidence/p17/selection.md)、[测试输入框保留情况](evidence/p17/pickers.md)和[四个版本的复算方法](evidence/p17/replay.md)。

[两路最近成交](evidence/p17/trades.md)按交易所编号、源时刻与价格口径核对，分开报告合格、可比、同价和冲突。真实同场比测仍为 0/5 天。

[双源连续缺口](evidence/p17/gaps.md)已按时段和证券分别复核。正式观察时还要对照上游心跳与序号，核对连接中断和恢复时间。

[停选复测](evidence/p17/abstention.md)要求同组四种情况均答对，简短提示与明确计数分别通过 12/192 和 0/192 组。另一套目录用[逐行判断](evidence/p17/flags.md)通过 78/192 组，未满足继续复试的条件。已知表头仍用本机规则核对。[按时交卷与配对](evidence/p17/pairs.md)另列两套目录的 3,072 条回执。

[单季利润核对](evidence/p17/quarters.md)延续公告摘录流程。已用七条披露复核原稿、更正稿和年度分季表。公告日筛选不能代替取得与校验时点。

[按周校验](evidence/p17/weekly.md)完成。日线不足时暂停，周表以科学计数显示成交额时按末位精度核对。与[分钟核对](evidence/p17/minutes.md)共用价格和股数的换算代码。两项都在离线页读取文件，不接实时源。

[前收和涨跌幅](evidence/p17/README.md)在保存前显示文件口径。支持 Tushare 与 BaoStock 的可选涨跌字段，按原始记录定位差异，预览时可以并排核对。[公开样例](evidence/p17/public.md)先在本机构建逐格检查。[08 与 09](evidence/p17/examples/README.md)演练跨格式整表核对。[两千行利润表](evidence/p17/parse.md)复核 192 次解析结果。已复核[五条安装升级路径](evidence/p17/installed.md)。[现金分派核对页](evidence/p17/cash.md)解释了一处文件前收差异。并发使用另行测量。真实双源观察仍需独立验证。

[试用手册](evidence/p17/guide.pdf)和[安装版记录](evidence/p17/installed.md)覆盖并装、五条旧库升级及回退路径。在安装版中用三种归母列名分别复核同一批[公开历史披露](evidence/p17/public.md#三种表头能否读出相同的结果)。

[刊发日与交易日](evidence/p17/periodicals.md)分开核对，报告正文推定与行情表直标分别计数。星期矛盾的三条留待核实，不能把次日刊物作为当日可交易的证据。

[分钟线核对工具](evidence/p17/minutes.md)支持同一交易日的本机双文件预检，单列开盘与收盘竞价。已核对文档中的历史片段。正式分钟回填和线上比测仍未开始。

[本机模型](evidence/p17/models.md)完成 1,536 次目录配对和 12 次安装版点击。三种备选设置均未满足复测条件，保留单一全称与名称在前的练习。

[逐屏回访 4.1.1](evidence/p17/review.md)收录 14 组画面和八项操作复核。调权回执和独立实验确认仍按[原修订](design/1.0.0/revisions.md)安排后续验收。

Linux Wayland 增加[主窗找回副窗](evidence/p17/displays.md)。原有副窗内的倍率提示保留，混合倍率和同倍率均需在实机复查。

[同时读表与看盘](evidence/p17/performance.md)的同口径复测覆盖 3,840 笔报价。读表吞吐量提高，仍观察到超过 200 毫秒的显示等待与超过 2 GiB 的内存采样。优先复核偶发停顿和可见操作。

[在窗口里选择文件和清空](evidence/p17/visible.md)共 3,840 次。复测时两种节奏的 P95 都缩短，但连续操作的峰值内存仍偏高。

[连续核对利润表](evidence/p17/memory.md)完成两组内存对照。另做[两万行日线](evidence/p17/parse.md#日线预览要多花多少时间)的三版交替复测。[安装版复测](evidence/p17/memory.md#安装版复测)与试验构建分开。两版各读 2,400 对虚构报表，P1.7 总用时缩短 25.6%，进程树 PSS 采样峰值的平均数降低 14.8%。同时看盘另行验证。

## Stock 1.0.0 · P1.6 公告对照与本机模型

[本机核对与验证范围](evidence/p16/README.md)包含[离线摘录助手](evidence/p16/excerpt.md)、中文公告模板、跨行和跨文件对照、明确单位及本机全称辨认。[Ubuntu 安装版](evidence/p16/installed.md)复查两家公司公告、回退和双屏操作。[四种模型组合](evidence/p16/models.md)分别核对桌面和轮换目录。另测[三种名称](evidence/p16/family.md)和[并发看盘](evidence/p16/performance.md)。[八小时运行](evidence/p16/endurance.md)另列订阅与窗口显示的首末偏差、最长间隔和超时笔数。新增[双路共同覆盖](../tests/performance/README.md#同一时点有几路合格)和[科目别名测试](../tests/performance/README.md#换一个科目名再试)。真实行情五日观察和模型在线费用另验。

## Stock 1.0.0 · 跨屏阅读修复

[修复与复验](../tests/platform/README.md#副窗跨屏后的阅读位置)针对同一盘口跨屏后的滚动归零。保留旧版试用包和手动适配入口。实机外屏比例仍待核对。

## 补测 · 同机复核和科目辨认

[安装版与 P0 交替运行](evidence/p15/ubuntu.md)。两版在重新启动后台后的报价恢复有稳定差异，重开至可搜索的耗时相近。对照[财报简称与全称](evidence/p15/models.md#同一科目改用财报全称之后)后继续保留本地科目验证。跟踪[多屏限制](evidence/p15/displays.md)。

## Stock 1.0.0 · P1.5 逐秒播放与整表核对

[两次八小时运行](evidence/p15/endurance.md)均正常结束。同一段 28,200 笔演示订阅，首版末笔比计划晚 14,349 毫秒，修订版末笔偏差 -2.3 毫秒。另核对[停顿前后](evidence/p15/stalls.md)的相邻绘制间隔。

当前工作覆盖[整表差异、回放计时与本机模型评测](evidence/p15/README.md)。[18 页试用手册](evidence/p15/guide.pdf)、[练习文件](evidence/p15/examples/README.md)和[离线对照](evidence/p15/timing.html)随测试包提供。[P1.4 的四个工作区与评审复核](evidence/p14/README.md)仍可追溯。真实行情观察、实机显示与新增模型费用的验收分别记录。

[同机对照与连续八小时](evidence/p14/ubuntu.md#endurance)覆盖切股、历史回看与副窗，采用离线演示库。完成 480 轮、24 次后台重启和 96 次副窗开关，核对计数后正常退出。

| 日期 | 版本 | 方案 | 当前状态 |
| --- | --- | --- | --- |
| 2026-12-27 | 1.0.0 | [长期自主投研总纲](plan-1.0.0.md) · [团队与经理培养](teams-1.0.0.md) · [绩效与主账户](allocation-1.0.0.md) | 产品方向和授权已确认，数值待校准，功能待实现。[验收场景](checks-1.0.0.md) · [清单](TODO.md#stock-100) |
| 2026-12-27 | 1.0.0 | [纯 Linux 行情与模拟成交](market-data-1.0.0.md) · [历史数据、时点与采购](data-budget-1.0.0.md) | Electron 与独立后台分工已确认。首年数据预算约 5,000 元，来源待核权、核价和实测。[离线验收](checks-1.0.0.md#market) · [五日比测](checks-1.0.0.md#live) |
| 2026-12-27 | 1.0.0 | [GPT 分工、订阅接入与模型考核](models-1.0.0.md) · [模型用量与月费](model-budget-1.0.0.md) | GPT 主导、C 队独立、优先使用已有订阅。新增模型费目标 100～150 元/月。资格、额度与账单待核。[离线验收](checks-1.0.0.md#models) · [授权试运行](checks-1.0.0.md#model-live) |
| 2026-12-28 | 1.0.0 | [桌面前端定稿](frontend-1.0.0.md) · [原型与画册](design/1.0.0/README.md) · [三条修订](design/1.0.0/revisions.md) | 设计 4.1.1 ＋ R1–R3 已确认。四个工作区、后台入口、视觉和关键路径已记录。[32 项桌面验收](design/1.0.0/acceptance.md)按期复验。[清单](TODO.md#frontend) |
| 2026-12-28 | 1.0.0 | [开发计划](development-1.0.0.md) · [开发智能体分工](development-agents-1.0.0.md) · [验收分配](acceptance-map-1.0.0.md) | 已确认六阶段、四次体验版、1＋3 协作和完整正式版范围。P0 四个方向已合流，已交 [P1 固定输入](evidence/p0/handoff.md)。[进度](TODO.md#delivery) |
| 2026-12-29 | 1.0.0-alpha.1 目标 | [P0 实施与派工](p0-1.0.0.md) · [技术选型与目录](p0-architecture-1.0.0.md) · [验收手册](p0-acceptance-1.0.0.md) | Ubuntu 24.04 amd64 和独立 Linux 后台已有[P0 离线安装包](https://github.com/agtaguero/Stock/blob/feature/p0-core/docs/running.md)。[19 项检查](evidence/p0/README.md#cases)中 11 项完整通过，8 项局部通过。完成[连续 8 小时运行](evidence/p0/performance.md#soak)，[真实来源 0/5 日](evidence/p0/sources.md)。待实体桌面、性能差距复验和发布审查。[五步进度](TODO.md#p0-steps) |
| 2026-12-29 | 1.0.0-alpha.1.p1.3 内部演示 | [可停止、可恢复的研究](p1-research.md) · [试用](running.md) · [费用与存储实测](evidence/p1/storage.md) | 已实现模拟公告去重、更正复查、七项权限、故障恢复及历史核账。已复验[两组各 360 轮的研究与看盘](evidence/p1/cycles.md)和[三窗并行延迟](evidence/p1/desktop.md)。[19 项离线对照](evidence/p1/README.md#cases)另列待测范围。[行情采购核对](market-sourcing-p1.md)已完成公开资料初筛，真实观察仍为 0/5 日。 |
| 2026-12-30 | 1.0.0-alpha.1.p1.4 内部试用 | [四个工作区](evidence/p14/README.md) · [本机日线](evidence/p14/data.md) · [模型验证](evidence/p14/models.md) · [性能](evidence/p14/performance.md) | 已实现逐时刻回看、成本试算、版本核对和离线模型核验。下一步先复测实体桌面的长帧与多屏，再按已确认的使用范围评估数据与模型。真实双源 0/5 日，未连接付费服务。 |
| 2026-12-30 | 1.0.0-alpha.1.p1.5 内部验证 | [逐秒播放和日线复核](evidence/p15/README.md) · [利润表](evidence/p15/income.md) · [四种本机模型组合](evidence/p15/models.md) | 支持保留原始数值的整表核对和按实际公告日筛选，真实数据仅限文件与公开样本。播放可分步追回短时延误。待实体多屏和有权使用的同口径数据复验。 |

<a id="platforms"></a>

## 桌面平台计划

| 平台 | 时间安排 | 核对重点 |
| --- | --- | --- |
| Ubuntu 桌面 | P1.7.1 [同包复核 22.04 和 24.04 amd64](evidence/p17/ubuntu-22.md)，待实体桌面 | [开工基线](p0-1.0.0.md#start)、安装与重开、中文输入、显示缩放、多屏、回看，以及本机和远程两种后台连接 |
| Windows 桌面 | 后续适配 | 安装与更新、原生依赖、快捷键、多屏缩放及同一套看盘路径 |
| macOS 桌面 | 后续适配 | 目标芯片与原生依赖、签名与公证、菜单与快捷键、触控板及同一套看盘路径 |

Windows 和 macOS 的先后与版本节点未定，不作为 P0 交付条件。各平台的[真机验收](p0-acceptance-1.0.0.md#platforms)分别留证。独立 Linux 后台另验无图形环境运行、鉴权和重连，三端共用服务协议。

## 体验版与内部验收

| 阶段 | 可体验的成果 | 计划节点 | 交接与验证 |
| --- | --- | --- | --- |
| [P0](development-1.0.0.md#p0) | 无 AI 看盘、数据中心、时点和回看 | 1.0.0-alpha.1 | [分工](p0-1.0.0.md#schedule) · [验收](p0-acceptance-1.0.0.md#cases) · [发布条件](p0-acceptance-1.0.0.md#release) |
| [P1](development-1.0.0.md#p1) | 单队自主研究，能授权、暂停、恢复与核账 | [内部演示](p1-research.md) | [分工](development-agents-1.0.0.md#p1) · [验收](acceptance-map-1.0.0.md#p1) |
| [P2](development-1.0.0.md#p2) | 多队独立封存、量化复现、受控研究工具 | 1.0.0-alpha.2 | [分工](development-agents-1.0.0.md#p2) · [验收](acceptance-map-1.0.0.md#p2) |
| [P3](development-1.0.0.md#p3) | 独立模拟账户、固定配置主账户和对照 | 1.0.0-beta.1 | [分工](development-agents-1.0.0.md#p3) · [验收](acceptance-map-1.0.0.md#p3) |
| [P4](development-1.0.0.md#p4) | 独立考核、总监调权与贡献复核 | 内部演示 | [分工](development-agents-1.0.0.md#p4) · [验收](acceptance-map-1.0.0.md#p4) |
| [P5](development-1.0.0.md#p5) | 长期运行、团队演进、月度回顾和恢复 | 1.0.0-rc.1 | [分工](development-agents-1.0.0.md#p5) · [验收](acceptance-map-1.0.0.md#p5) |

四次对外体验版仍按各自的发布条件验收。P1 使用 `v1.0.0-alpha.1.p1.3` 至 `v1.0.0-alpha.1.p1.7` 标识五轮内测快照，不替代 P0 或 P2 的计划节点，不发布正式 Release。行情比测、模型试运行与真实时间前瞻模拟分别从 P0、P1、P3 具备条件时启动，见[真实验证安排](development-1.0.0.md#live)。RC 后另核[正式发布条件](development-1.0.0.md#release)。团队长期资格按实际证据积累。
