# 观潮 · Stock

观潮是一款沪深 A 股桌面研究工具。输入代码查延迟行情，核对两家服务的历史日线，或导入自己的文件按当时可见版本回看。

**[下载 P1.9.11 桌面包（.deb）](https://github.com/agtaguero/Stock/releases/download/v1.0.0-alpha.1.p1.9.11/guanchao-stock-p1-1.0.0-alpha.1.p1.9.11-linux-amd64.deb)** · [SHA-256 与完整试用包](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.11) · [安装与回退](docs/running.md) · [试用指南](docs/evidence/p19/patch11.md) · [更新日志](CHANGELOG.md)

Ubuntu 22.04 和 24.04 LTS 共用一份未签名的 amd64 预览包，桌面已含后台。已有 P1 资料时，请先在「后台 → 后台连接」创建并另存备份，退出旧程序和后台。P1.9 至 P1.9.11 共用第 5 版数据库，P1.4 至 P1.8 的旧库首次打开时会升级。回退请用旧程序和原备份恢复到空目录。

[双系统安装与行情实测](docs/releases/v1.0.0-alpha.1.p1.9.11-checks.md)包括两版 Ubuntu 从 P1.9.10 升级和回退、首页日线与盘后分时复算、行情来源差异及四项公开下载。另见[版本说明](docs/releases/v1.0.0-alpha.1.p1.9.11.md)。

**独立 P2 演练**　[提醒到了，哪条逐笔记录还能用](docs/evidence/p2/receipt-window.md)提供[单文件页面](docs/evidence/p2/receipt-window.html)。点「证明晚一秒」或「晚一微秒」，看同一条记录为何不能模拟成交。仅用合成条件，未加入上述安装包或 18 页合集。

## 看真实行情

在首页手查一只股票，或刷新一页收藏，展开[本页区间对照](docs/evidence/p19/watch-days.md)。用同一组日期对照最多五只，图上可[定位缺报两端](docs/evidence/p19/bar-gaps.md)。在[盘后分时](docs/evidence/p19/minute-range.md)选两格核对中间的收盘变化和量额，移动光标不发请求。

想先看一整天，可以直接选[沪深收盘表](docs/evidence/p19/market-table.md)，选过去一个开市日后按「查询收盘表」。按市场、收藏、涨幅或成交额查看，在表内找代码。已载入名录时还能找简称。只查历史收盘，无需先查一只股票。 金额或涨跌幅相同时按代码升序，缺值排在最后。详见[排序核对](tests/performance/sort-ties.md)。

[量额差异](docs/evidence/p19/activity-precision.md)列出手数、股数、原金额和差额。可在收盘表核一天，或从「昨收核对」逐日检查两家同股原价日线。

[个股快照](docs/evidence/p19/stock-snapshot.md)可单独查询价格和状态。点「查看真实行情」，输入六位沪深代码后选择「查询个股快照」。无需先取得主日线。按自然日缓存，显示的是行情日记录，无法确认当下可交易。

[首页单查快照](docs/evidence/p19/home-snapshot.md)在输入有效代码后直接显示按钮。有收藏时可展开「单只快照」并选择本页一只。选中后仍需点击才会联网。

个人库「看盘」首页把[行情收藏和演示自选](docs/evidence/p19/home-shortcuts.md)分开。忘了代码可点「按名称找代码」，查某日市场可点「沪深收盘表」。试验通知时间可点「B 队提醒延迟」，同屏比较 1、5、15、30 分钟。

**[从空白首页直接查价](docs/evidence/p19/first-quote.md)**。未收藏时输入 6 位代码，按回车就能看到返回价、行情日和日线。已收藏时点「查询本页」。

在主窗口按 **Ctrl+Shift+K** 或点 **查看真实行情**。输入沪深六位代码，再点 **查询行情**。先看行情日和接收时间。休市或上游滞后时，最近一行可能仍是之前的交易日。「体验演示」只显示虚构数据。

**[收盘概览](docs/evidence/p19/market-close.md)**　分别点查三只指数的高低收、两市成交额和带数据日期的涨跌家数。先查过对应指数时，还能在本机逐项核对同日点位。两份汇总可能不是同一天。

不记得代码时可[按名称找代码](docs/market-quotes-p19.md#names)。手动载入沪市或深市的当前名录，搜索词留在本机。选中后另点查询。

**[我的行情](docs/evidence/p19/favorites.md)**　输入代码后点星形收藏。回到个人看盘首页可手动查询当前页的 1 至 5 只，点一行看日线。只在本机保存代码，重开不会自动查价。

展开首页[开市日历](docs/evidence/p19/session-days.md)，可核对休市安排和本页行情日。比如 2027 年 1 月 1 日看到 12 月 31 日的行情，正好对应前一开市日。日历不能确认个股交易状态。

两次手动查同一页后，展开[与上次比较](docs/evidence/p19/watch-refresh.md)可逐只对照七项。只在其中一次出现的记录单列，缺股不回填。

若查询未更新，先看[服务名与中断阶段](docs/evidence/p19/quote-connection.md)。如有等待要求，请在指定时间后手动再查。原有结果请认准上次接收时间。

有自己的逐笔成交时钟时，可在「核对行情文件 → [盘中时效](docs/evidence/p2/freshness.md)」按每秒、每 5 秒和每 30 秒检查。用[四行样例](apps/desktop/renderer/quotes/freshness-template.csv)观察长时间无新报价时的变化。

点[两路同查](docs/evidence/p2/joint-clocks.md)，可以让两份本机文件按相同的时刻复查。虚构样例每 30 秒检查一遍，462 次两路都够新，成交时刻却一次也没对齐。

[多股查询](docs/market-quotes-p19.md#group)支持粘贴或点选 2 至 5 只沪深 A 股。确认待发送代码后，点一次查询。列表会分开显示各股的行情日，点「查看日线」可直接做同日对比。

可在合查结果下展开[逐日对照](docs/market-quotes-p19.md#group-days)，按同一日期看全组开高低、返回价和量额。某股没有返回或缺少前价，原位留空。切换日期不再请求。

[指数对照](docs/market-quotes-p19.md#index)可单看上证指数、创业板指或沪深个股的历史日线，最多 250 条。查齐两边后，用同一历史日作起点看收盘变化。

想看更长的个股历史，点「查看真实行情 → [千日行情](docs/evidence/p19/long-history.md)」。按需分别查原价和比例前复权，每次最多 1,000 条。可逐日对照四价，或查看日、周、月 K 线。仅用于历史核对。

[复权比例](docs/evidence/p19/ratio-breaks.md)可以定位相邻开市日之间的变化。查齐两种口径后选日期，手填实施公告每股或每十股含税金额，比较按分取整前后的偏差。

还可[另查这两天](docs/evidence/p19/paired-basis.md)的前复权。上海、深圳各选一只，六月各有 7 项、6 项相差超过一分。同一只股票的两家历史复权价也可能不同，查看差额时请保留来源。

[两日对照没有更新时](docs/evidence/p19/paired-basis.md#两日对照中断时)可区分 A股数据 API 返回失败、空数据、连接问题、取消和限流。等按钮恢复后，按需手动重试。刷新失败的旧值有保留提示，不自动补查。

**[为什么昨收和前一天收盘不同](docs/evidence/p19/day-reference.md)**　在主窗口里先查个股，再点「昨收核对 → 查询昨收参考价」。选中某个交易日，可另查累计因子。页面会列出缺行和到分后才相同的记录，不改上方报价。

**[看一天的盘后分时](docs/evidence/p19/minute-archive.md)**　在主窗口先查个股，再点「盘后分时」，选已过去的交易日并手动查询。用左右键查看每格收盘价、累计与增量，展开查看日线异同。来源未回显股票代码时标明按请求关联。采样有可能漏掉当日极值，不用于交易。

**[晚看几分钟](docs/evidence/p19/minute-offsets.md)**　在已查分时上固定起点，逐项对照真实历史的 1、5、15、30 分钟价差和区间量额。四档查询只使用本机窗口中已有的记录。

手动查到个股或指数后，可切换[日、周、月 K 线](docs/evidence/p19/candles.md)。完整开市日才画出整根，缺行可定位。查看和翻页不增加请求。

**本机五分钟线**　已有五分钟 CSV 时，点「查看真实行情 → [本机五分钟线](docs/evidence/p19/five-minute.md)」查缺段和四价。也可保存[离线 HTML](docs/evidence/p19/five-minute.html)和[表头](docs/evidence/p19/five-minute-template.csv)到手机。

1. 在本机主窗口点 **查看真实行情**，输入 6 位代码，点 **查询行情**。「体验演示」打开的是虚构股票。只看市场分布时可以直接点 **查询市场涨跌**。
2. 先看 **行情日**。免费档约 5 分钟更新一次，实际延迟可能更久。展开「行情依据」，核对本机接收时间、上一交易日和下一计划开市日。休市时仍可能看到上个开市日的记录。
3. 点 **日线互核 → 查询TickFlow日线**，查看两家服务对相同日期的开、高、低、收是否一致。要核对同一来源的前复权价，选「复权核对」。两项都需主动点击，不会覆盖原价。

可再展开[核对成交量与成交额](docs/evidence/p19/day-activity.md)。按共同日期查两家原数、差额、单位和缺项。沪深两个固定样例各 30 日的四价相同，金额数值却均有差异。只复用刚才的两次查询，不自动修正报价。

查股时将当前代码或已确认的组合发给 A股数据 API，查市场分布不发代码。手动载入名录时向 TickFlow 发送交易所与品种，互核和指数历史每次只发送一个代码。服务方可见网络地址。无需注册、密钥或付款。仅供本人非商业研究，请勿分发真实行情。日期不能证明盘中成交时间，上条收盘也不一定是交易所昨收。[来源、隐私及日期说明](docs/market-quotes-p19.md) · [常见问题](docs/evidence/p18/README.md)

## P1.9 · 行情依据、B 队与提醒延迟

**[P1.9.10 窄窗切页](docs/evidence/p19/patch10.md)**　在大字模式中收窄窗口后立即切换到团队、实验或账户页。工作区侧栏按当前宽度收起，选中股票时仍可按 W 展开解释。

**[P1.9.9 试用指南](docs/evidence/p19/patch9.md)**　查两张沪深收盘表，分别核对涨跌方向与累计因子。盘后分时可固定一个起点。完整包打开 `00-START.html`，离线查看 B 队个人复盘、两路回执与云端缓存用量。

[两轮八小时桌面对照](docs/evidence/p19/performance.md)可[离线查看](docs/evidence/p19/performance.html)。按轮次、原生选文件和页内输入分开看内存、切股、整表核对和播放。另测[相邻 100 对重新启动](docs/evidence/p19/performance/local-startup.md)。

[按进程看内存](docs/evidence/p19/performance/process-split.html)可在断网后比较 P1.9 初版与 P1.9.8 的两轮八小时记录。[交换顺序后](docs/evidence/p19/performance/process-reverse.md)单列各类进程、窗口前移和同轮耗时。此页在预览版发布后补充，需单独下载。

从[试用指南](docs/evidence/p19/trial-guide.md)了解两条用法。真实行情要安装桌面版，在主窗按 `Ctrl + Shift + K` 手动查。带 `00-START.html` 的新试用包可在解压后按用途打开离线页，使用随附虚构表格练习。

**[P1.9.8 试用指南](docs/evidence/p19/patch8.md)**　从个人首页查快照、找代码、看沪深收盘表。对照 B 队提醒晚到与后台获证晚到的差别。模型、量化和通知使用独立的合成数据。

[核对两日因子](docs/evidence/p19/session-factors.md)在两日原价齐全后按需查询。能区分换算精确相同、按分取整后相同、仍不同和待核。只向服务发送日期。

[两日涨跌对照](docs/evidence/p19/session-shift.md)　手动查完沪深收盘表，再选「另查前日」。点选下跌转上涨、仅当日或昨收参考不同的股票。第二次只发前一开市日的日期。

**开发版 · [缓存用量](docs/evidence/p2/cloud-meter.md)**　在[离线页](docs/evidence/p2/cloud-trial.html)或桌面「投研演练 → 云端通道 → 用量月报 → 缓存用量」核对一次回复。选三种合成例或本人去标识的 `usage` 数字对象，避免重复计入命中和推理。不会连接供应商。

[拆开估值差](docs/evidence/p2/delay-amounts.md)可在[第二路提醒](docs/evidence/p2/channel-paths.html)切换等待、本金和提醒方式。沿用 20 份虚构计划，查看逐日变化、持仓和费用。两档当天都没成交，收盘估值仍可能拉开距离。

**开发版 · [看到之后的决定](docs/evidence/p2/personal-actions.md)**　在[离线页](docs/evidence/p2/channel-paths.html)点「看后决定」。可以只用虚构例，或从本人匿名的三份复盘表起步，另填第四张决定表。费用空缺、没记录、不操作、委托未成交分开列。

**[P1.9.7 试用指南](docs/evidence/p19/patch7.md)**　按 **Ctrl+Shift+K** 输入代码，独立查快照。另查日线后可看盘后分钟、昨收和因子。B 队的同一委托可按手机、邮件分别复核，模型试运行有 14 天合成样例。

[首批云端试运行记录](docs/evidence/p2/cloud-trial.md)可在离线页核对 B 队与总监的交付、最低余额和新增费用。可读本人匿名数字表，未启用生产通道。

**[P1.9.6 试用指南](docs/evidence/p19/patch6.md)**　首次打开就能单查沪深日线。收藏后可比较两次手查，千日行情可对照两家的前复权。可按检查点复核两份本机成交时钟。用 B 队手记复盘一封早已看到、却在截止那一秒才记下的邮件。

**[消息收到后何时看到](docs/evidence/p2/read-times.md)**　在「模拟月报 → 第二路提醒 → 何时看到」，也可下载[手机离线页](docs/evidence/p2/channel-paths.html)。20 份虚构计划、20 万元、双路等 1 分钟，按送达有 10 份模拟成交，另要求本人已看并已记下时为 9 份。只在本机核对，不外发。

**[手机上直接填时间](docs/evidence/p2/view-clock.md)**　打开[离线页](docs/evidence/p2/channel-paths.html)，选择「按时刻填手记」。手机可只带一张不含价格的匿名表。回电脑后与计划和逐笔配对。手记不证明送达。

**[P1.9.5 试用指南](docs/evidence/p19/patch5.md)**　个人库首页可直接手查收藏代码、查看开市日历，日线互核可比较两家量额。用手机和邮件分别核对 B 队提醒，查看跨日可卖量。用同题复核比较三种云端格式的合成答卷。

**[P1.9.4 试用指南](docs/evidence/p19/patch4.md)**　用「查看真实行情 → 收盘概览」分别查指数和涨跌家数的日期。投研演练增加跨年四表、多股冻结、手机与邮件重连。可用[去标识费用表](docs/evidence/p2/attempts.md)逐个核对任务、尝试和费用。

**[关窗与重连](docs/evidence/p2/background.md)**　[手机离线页](docs/evidence/p2/background.html)可分别切换手机和邮件的许可，查看重连时哪些旧提醒已过期。桌面入口在「投研演练 → 通知演练」。只操作虚构收件端，不安装后台或外发。

**[同一委托的两路收件](docs/evidence/p2/order-notices.md)**　在主窗口点「投研演练 → 通知演练 → 关窗与重连 → 委托全程」。也可以下载[手机离线页](docs/evidence/p2/background.html)。切换「手机获证较晚」，看看为什么一条较早送达的消息也会错过第一档报价。全部使用虚构资料。

**[更正先到，旧委托后到](docs/evidence/p2/inbox-order.md)**　打开[手机离线页](docs/evidence/p2/background.html)点「收件顺序」，或在支持此功能的开发版中搜索同名入口。把邮件切到 09:56:40，比较「收件端」与「后台获证」，再点「后一秒」。单文件可以手动保存虚构邮件。

**[同样晚 5 秒](docs/evidence/p2/notice-seconds.md)**　点「送达还是获证」，观察手机消息晚到和后台晚拿凭证有什么区别。可以换成邮件，或改用两路中先满足条件的那一路。

**[手机和邮件回执配对](docs/evidence/p2/receipt-pair.md)**　两路各有受理和送达证明。逐份查看后台重启前后的记录，比较第 74 秒与第 75 秒确认对模拟报价的影响。

**[本机启动](docs/evidence/p19/early-start.md)**　没有保存远程连接时，桌面就绪前先载入后台模块。两轮各 100 对，启动到搜出正确结果的配对中位差分别减少 37.41 和 33.23 毫秒。文档载入稍慢，数据目录仍须等桌面确认后才打开。

**[日线光标](docs/evidence/p19/day-cursor.md)**　复用未变化的图形与刻度。两台 Ubuntu 24.04 的 32 对输入比较中，31 对页面确认耗时缩短，一对持平。下一帧等待相近。

**[整表核对](docs/evidence/p19/merge-rows.md)**　两份各两万行的日线首次生成对照表时，六组配对中位耗时均降低。Python 分配峰值下降 37.5% 至 49.4%。不重合样本的末页慢约 15 微秒。

**[安装版首次核对](docs/evidence/p19/compare-ubuntu.md)**　从点下核对到首页出现，顺序归并版在两台 Ubuntu 24.04、两种输入下各缩短 10 至 17.3 毫秒。原生文件选入等待增加，末页变化不一致。

**[按列读表的安装版复测](docs/evidence/p19/installed-columns.md)**　两台 Ubuntu 24.04 上核对两份各两万行的合成日线，点击到首页的 48 对差值全部下降，四组配对中位数缩短 35.35 至 52.70 毫秒。

**[一次定位日线列名](docs/evidence/p19/column-reader.md)**　在顺序归并的基础上，四组输入各用两台机器测量。两份各两万行的 CSV 生成核对首页，64 对计时均缩短。各组配对中位数少用 32.76 至 45.96 毫秒。

**[日线数值校验](docs/evidence/p19/daily-values.md)**　核对两份各两万行的合成文件时，在内存中生成首页的 64 对计时和 CPU 时间均缩短，各组配对中位数少用 21.91 至 66.55 毫秒。Python 分配峰值未增加。末页无一致改善。

**[安装后核对两万行](docs/evidence/p19/installed-values.md)**　两台 Ubuntu 24.04 的开发构建中，优化数值校验后 48 对首次核对均更早看到首页。四组中位差缩短 18.90 到 31.30 毫秒。末页一组慢 0.60 毫秒。

**[两笔买单同时到达](docs/evidence/p2/shared-book.md)**　[下载单页](docs/evidence/p2/shared-book.html)可离线调整手机或邮件等待时间，查看哪笔委托先占用资金、何时确认撤单。20 万元示例中，甲、乙同秒申请，顺序互换使当日模拟损益相差 310.93 元。全程使用虚构记录。

[重启核账](docs/evidence/p2/reconcile.md) 可比较三种云端协议。先收到用量凭证就断开，迟来的回答还会被用来写结论吗？在「投研演练 → 云端通道 → 流式回执」切换退出位置。只读合成记录，未连接模型。

想看连接断开后怎么处理，在「云端通道 → 流式回执」选 [HTTP 中断](docs/evidence/p2/cloud-http.md)。同一张表核对三种格式、两轮任务的完整答复和独立用量。只读固定演练，无需登录。

在「投研演练 → 总监复核 → [B 队最后一秒](docs/evidence/p2/team-deadline.md)」分别改变答卷和计量到达的时间。也可保存[离线单页](docs/evidence/p2/team-deadline.html)，比较签署维持、沿用旧版和冻结三种结果。

**[20 份计划的延迟复盘](docs/evidence/p2/cohort.md)**　另存[独立 HTML](docs/evidence/p2/cohort.html)，切换手机、邮件与等待档，分别查看未送达、未证实、已过期和未成交。可在本机载入两份匿名输入。完整试用包已收录。

**[完整季度的模拟账本](docs/evidence/p2/quarter.md)**　打开[离线季报](docs/evidence/p2/quarter.html)，从 20 万元起步，比较同一批 B 队计划在两路、仅手机或仅邮件下的四档结果。另有[日结表](docs/evidence/p2/quarter-accounts.csv)与[开销表](docs/evidence/p2/quarter-costs.csv)，个人金额默认空白。

在季度复盘选择「[买前仓位检查](docs/evidence/p2/cap-trial.md)」。固定同一天，对比原申请、整笔拦截和两种减量。还能查看未买入却在收盘时超限的情况。

「体验演示 → 团队 → 从哪里来」可[按时点查阅线索和漏选](docs/evidence/p2/intake.md)。回到 10:33:01 时只能看到刚收到的 9 条。收盘后可逐条核对 6 次合并，另看暂放抽查。

进「[四队独立意见](docs/evidence/p2/seals.md)」，回到 16:05 看已封存的 A 队和仍未提交的 B 队。到 16:20 一起拆开。另选海川精工，复核 13.6% 提议为什么超过 12% 上限。

从「投研演练 → B 队实验 → [自研工具](docs/evidence/p2/impact.md)」查看成本估算失败的两项检查。试跑一笔固定输入，再停用排队中的下一笔。

打开「自研工具 → [运行限制](docs/evidence/p2/worker-limits.md)」，可在本机核对两组虚构估算、内存上限、超时和越界终止。检查后撤回临时试算许可。

**[跨年四表复核](docs/evidence/p2/year-review.md)**　可在 B 队实验里选择三张候选日线和一张对照表，也可直接保存[单文件页面](docs/evidence/p2/year-review.html)离线使用。从全年逐季查到每一组，区分领先对照与自身盈利。文件不上传，不计新盲样。

**[复核领先能否维持](docs/evidence/p2/year-gaps.md)**　展开[单文件](docs/evidence/p2/year-review.html)的同名入口。B2 每组额外扣 15 基点后，对原对照领先 3.05，对三只等权落后 2.24。可以定位最影响结论的原始日线。

**单独下载**　将[手机与邮件延迟复盘页](docs/evidence/p2/book.html)存到本机，在浏览器打开。试一试邮件晚确认 30 秒，等 1 分钟与等 5 分钟的价差方向为什么相反。也可选自己的历史盘口文件并手填时刻。[虚构模板与操作步骤](docs/evidence/p2/book.md)。完整 ZIP 中也有这一页，打开它无需更换已安装的桌面包。

**[什么时候才知道已送达](docs/evidence/p2/book-proof.md)**　在新版单页点「试用迟到证明」。手机先收到，邮件先拿到证明。等 1 分钟和 5 分钟，先能复盘的渠道会互换。设为 09:31:30 可以只看当时已知的部分。

[送达记录早晚一秒](docs/evidence/p2/receipt-clock.md)会改变原来的候选吗？在[单页](docs/evidence/p2/book.html)里试「迟到证明」，等 5 分钟，展开「送达时间有偏差，结果会变吗？」。

「云端通道 → [岗位预检](docs/evidence/p2/routing.md)」按虚构余量核对 11 个岗位。试着暂停 GPT，核对 C 队和四席反方能否独立继续。

可用「投研演练 → 云端通道 → [同题复核](docs/evidence/p2/benchmark.md)」逐题对照三种合成回执。两边按时交 18、19 题，按时且正确都是 17 题。也可下载[离线页](docs/evidence/p2/benchmark.html)和[数字表示例](docs/evidence/p2/benchmark.csv)。不调用模型，不用于换任。

P1.9.3 新增「云端通道 → [额度预留](docs/evidence/p2/reservations.md)」。对照中断前后两队占用的额度，核对重启、迟到回执和停止后的用量。只回放合成数据。

在同一页增加[总监晚一秒排队](docs/evidence/p2/cloud-priority.md)。改变短期、本周上限与允许推迟的工作，比较原来全固定与跨批让位的结果。仅作本机试算。

**[E 队能用几次](docs/evidence/p2/team-limits.md)**　「投研演练 → 团队隔离 → 机动额度」里可改两窗余量与团队分配。给 E 队 10 次，通道只余 13 格，前四项占去 8 格后只能排入 5 项。切到「中断复盘」看三路怎样共用两个并发名额。只在本机演练。

**[C 队能否独立复核](docs/evidence/p2/c-challenge.md)**　在主窗口进入「投研演练 → 团队隔离 → C 队反证」。把反方计量从第 157 秒调到第 156 秒，可以看到原经理赶上签署和六例的量能差距。两岗均只用固定回执。

**[两项利润分开更正时](docs/evidence/p2/earnings-review.md)**　在主窗口「投研演练 → 团队隔离 → A 队更正」核对单季累计差额。先看第 120 和 128 秒，再把反方计量拨晚一秒。B 队保留两版样本，D 队独立计量。全部是合成演练。

「云端通道 → 流式回执 → [分段工具调用](docs/evidence/p2/tool-stream.md)」对照三种协议的首轮申请、复算和续问。只用合成记录，未接通实际模型。

「通知演练 → [日报与周报](docs/evidence/p2/digests.md)」可核对手机简讯、邮件摘要和完整事件表。把凭证获知时间从午夜前一秒移到零点，观察哪份报告会改变。所有内容均为本机演练。

「投研演练 → 团队隔离 → [换队与转述](docs/evidence/p2/private.md)」展示三项虚构课题。查看 B 队接到转述后，为什么这一题退出严格比较，损益仍然保留。

「投研演练 → B 队实验 → [同分怎么选](docs/evidence/p2/tied-sample.md)」可从第 40 名查到第 41 名。[保存单页](docs/evidence/p2/tied-sample.html)和[示例数字表](docs/evidence/p2/tied-sample.csv)后可断网复核。把截止时刻移后一秒，观察退出和迟到修订怎样改变名单。

打开[送达与回执](docs/evidence/p2/transport.html)，在第 40 和第 41 秒之间切换。已确认的合成邮件可以保存为 EML。[如何查看](docs/evidence/p2/transport.md)

「模拟月报 → [跨日提醒](docs/evidence/p2/overnight.md)」可逐秒比较断线重连、撤单中成交和节后可卖股数。保存[手机单文件演练](docs/evidence/p2/overnight.html)后可断网使用。只含虚构记录。

在「模拟月报 → [第二路提醒](docs/evidence/p2/channel-paths.md)」逐日比较手机、邮件和两路合看。也可下载[单文件复盘页](docs/evidence/p2/channel-paths.html)。内置三天样例演示为什么多成交一次、少成交一次会在合计里抵消。

[手机获证和逐笔同秒](docs/evidence/p2/print-receipts.md)时，模拟月报会保留凭证并排除这一笔。可切换手机前后各一秒与四种邮件情形，独立核对买卖。

| 想做什么 | 从这里开始 |
| --- | --- |
| 对比两只股票或自己的文件 | 依次手动查股后选[同日对比](docs/market-quotes-p19.md#pair)。选择[本机对照](docs/evidence/p2/quote-archive.md)核对自有历史和因子。也可直接查[文件昨收与停牌](docs/evidence/p19/daily-proof.md)。离线也可[对照两份行情 CSV](docs/evidence/p2/audit.md#在开发版桌面核对)。 |
| 复查量化团队 | 在「投研演练 → B 队实验」复查[六例](docs/pilot-research-p19.md)。扣费后 4.20%，低于合成基准 5.00%。另看[近 30 天](docs/evidence/p2/blind.md)为何六条新样本只计五条。 |
| 看晚几分钟还能收到什么 | 在「通知演练」分别订阅 B 队的手机和邮件测试收件箱，点「一键回放」。[对照送达后 1、5、15、30 分钟](docs/team-following.md#delay)的报价，或[只保留一只标的](docs/evidence/p2/watch.md)的风险和退出提醒。 |
| 看云端服务如何处理资料 | 选「云端通道」，看[资料权限](docs/evidence/p2/rights.md)、[中断和跨月恢复](docs/evidence/p2/recovery.md)、[用量与费用](docs/evidence/p2/usage.md)。三种云端协议使用合成回执，不回退到本机模型。 |
| 看模拟组合和实际开销的区别 | 在[总监复核](docs/evidence/p2/director.md)查缺席和预算，去[模拟月报](docs/evidence/p2/journey.md#desktop)比较五个账户、[经理交接](docs/evidence/p2/terms.md)和[项目开销](docs/evidence/p2/project.md)。 |

**投研演练使用独立的虚构数据。** 真实报价不触发模型、提醒或委托。没有调用生产模型，没有向手机或邮箱外发消息，没有连接券商、付费或实盘交易。

不安装也可以从完整试用包分别打开[手机与邮件](docs/evidence/p2/notices.html)、[模拟成交](docs/evidence/p2/execution.html)、[样本复核](docs/evidence/p2/lab.html)、[盘口与延迟](docs/evidence/p2/book.html)、[送达与回执](docs/evidence/p2/transport.html)、[20 份计划](docs/evidence/p2/cohort.html)、[季度复盘](docs/evidence/p2/quarter.html)、[跨年四表](docs/evidence/p2/year-review.html)、[关窗与重连](docs/evidence/p2/background.html)、[多股冻结](docs/evidence/p2/shared-book.html)、[跨日提醒](docs/evidence/p2/overnight.html)、[同题复核](docs/evidence/p2/benchmark.html)、[总监复核](docs/evidence/p2/team-deadline.html)、[同分怎么选](docs/evidence/p2/tied-sample.html)、[第二路提醒与查看手记](docs/evidence/p2/channel-paths.html)、[首批试运行](docs/evidence/p2/cloud-trial.html)、[本机五分钟线](docs/evidence/p19/five-minute.html)和[两轮桌面性能](docs/evidence/p19/performance.html)共十八份 HTML 页面。更多资料见 [P2 演练与证据](docs/evidence/p2/README.md)、[行情实测](docs/market-history-check.md#desktop)、[启动计时](docs/evidence/p19/startup.md)和[安装版性能记录](docs/evidence/p19/performance.md)。

[开发版首屏对照](docs/evidence/p19/renderer.md)记录了入口脚本压缩前后的 150 次桌面启动。三次试验都保留首次初始化和最慢一次记录。

[从发行包到搜到股票](docs/evidence/p19/release-start.md)可核对四个版本的 600 对重开和另列的 12 次初始化。两轮中 P1.9 比 P1.8 分别多用约 6 和 7 毫秒。

P1.9.3 主窗还可在[核对本机资料时先查行情](docs/evidence/p19/quick-open.md)，快捷键 **Ctrl+Shift+K**。输入代码不会自动查询。两组共 48 对安装版重开均提前完成输入，未计入公网等待。

[试点规划](docs/team-following.md) · [进度与未完成项](docs/TODO.md#pilot) · [Ubuntu 双版本要求](docs/ubuntu-releases.md) · [P1.9 初版说明](docs/evidence/p19/README.md) · [P1.9 历史下载](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9) · [P1.9.1 历史下载](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.1) · [P1.9.2 历史下载](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.2) · [P1.9.7 指南](docs/evidence/p19/patch7.md) · [P1.9.6 指南](docs/evidence/p19/patch6.md) · [P1.9.5 指南](docs/evidence/p19/patch5.md) · [P1.9.4 指南](docs/evidence/p19/patch4.md) · [P1.9.3 指南](docs/evidence/p19/patch3.md) · [P1.9.2 指南](docs/evidence/p19/patch2.md)

## P1.8 · 沪深真实行情

[查询与收藏](docs/evidence/p18/README.md) · [数据口径和测试方法](docs/market-quotes-p18.md) · [P1.7.1 历史版本](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.7.1)

可查最新价、开高低、成交量、成交额、换手率和最近最多 30 条日线。分别标示行情日、接收时间与上游降级。没有提供交易所秒级报价时间。此入口与自选演示、模型、账户和提醒分开。开发中另对沪深各一只股票做了[历史日线交叉核对](docs/market-history-check.md)。正式两路盘中比测仍为 0/5 个交易日。

![首次打开真实行情面板，尚未请求数据](docs/evidence/p18/start.png)

## 策略赚了 5.6%，为什么没买

打开「体验演示」，选择澄远动力和「收盘后 17:20」，按 **W**。扣除演示成本后还剩 4.2%，低于 5.0% 的基准。点费用入口，在实验里试算需要把成本降到多少。在团队页回到 15:20，此时能看到验证结果，还看不到 16:20 才作出的决定。

![澄远动力的分时、判断和成本](docs/evidence/p17/views/p17-why.png)

| 可以试什么 | 数据范围 |
| --- | --- |
| 按 Ctrl 1 至 Ctrl 4 在看盘、团队、实验和账户间移动，按时间追溯决策 | 四队和账户是合成演示。单队研究后台另行启动。 |
| [预览本机日线](docs/evidence/p14/data.md)，确认后保存。按代码、截止日与版本查看，核对一分钱的差别 | 支持规范 CSV、Tushare 日线 CSV 或响应 JSON、BaoStock 不复权日线 CSV。导入数据单独保存，正式双源观察 0/5 日。 |
| [对照两条披露](docs/evidence/p16/README.md)，同时核对公告日、损益和每股收益 | 支持中文公告摘录和 Tushare 利润表的指定字段。文件只读，日期不代表资料当时已可用。 |
| 在已有的 llama.cpp 或 Ollama 上[核验两份虚构财报](docs/evidence/p14/models.md#local) | 手动触发，检查抄录金额、定位原文或全称辨认。只发固定 TEST 样例。未配置可跳过。模型可能抄错金额或行号。云端协议只做离线检查。 |

## P1.7 · 文件、模型与性能复核

用试用资料库打开「导入本机日线」，选 [08](docs/evidence/p17/examples/08-fictional-reference.csv)。展开「对照文件值和重算值」，看第 2 条为什么从 0.83% 变成 1.68%。关闭预览后，用 [09](docs/evidence/p17/examples/09-fictional-crosscheck.csv) 做整表核对。前两条量价一致，第三条两份文件都缺前收，仍需待核。

| 核对内容 | 操作和记录 |
| --- | --- |
| 历史行情 | [保存前检查涨跌幅](docs/evidence/p17/README.md) · [样例与预期结果](docs/evidence/p17/examples/README.md) · [分派公告与前收](docs/evidence/p17/cash.md) · [刊发日与交易日](docs/evidence/p17/periodicals.md) |
| 双源覆盖 | [两路能否互补](docs/evidence/p16/coverage.md) · [同一只连续缺几轮](docs/evidence/p17/gaps.md) · [同一秒的成交价能否比较](docs/evidence/p17/trades.md) · [离线练习](docs/evidence/p17/trades.html) |
| 周期与单位 | [分钟线为何缺行](docs/evidence/p17/minutes.md) · [三条日线够算一周吗](docs/evidence/p17/weekly.md) · [虚构日线 11](docs/evidence/p17/examples/11-fictional-daily.csv) · [虚构周线 12](docs/evidence/p17/examples/12-fictional-weekly.csv) |
| 中文利润表与模型 | [三种归母列名](docs/evidence/p17/README.md#另一处改动涉及利润表的归母列) · [逐组复查](docs/evidence/p17/models.html) · [1,536 次目录配对 CSV](docs/evidence/p17/models.csv) |
| 选行与时限 | [逐行判断](docs/evidence/p17/flags.md) · [按时交卷与配对正确率](docs/evidence/p17/pairs.md) · [切换时限复算](docs/evidence/p17/pairs.html) |
| 读表与桌面 | [拔掉屏幕后找回副窗](docs/evidence/p17/displays.md) · [安装版读表对照](docs/evidence/p17/memory.md#安装版复测) · [12 轮内存图](docs/evidence/p17/memory.html) · [窗口实测 3,840 对](docs/evidence/p17/visible.md) · [日线预览 CPU 用时](docs/evidence/p17/parse.md#日线预览要多花多少时间) |
| 窗口与后台 | [P0 与 P1.7 同机对照](docs/evidence/p17/ubuntu.md) · [45 项逐轮数据](docs/evidence/p17/desktop.html) · [逐笔停顿](docs/evidence/p17/playback.md) |
| 连续运行 | [八小时实测](docs/evidence/p17/endurance.md) · [五轮时间图](docs/evidence/p17/endurance.html) · [内存按进程分解](docs/evidence/p17/footprint.md) · [传入内容与路径](docs/evidence/p17/selection.md) · [两种选文件方式的八小时对照](docs/evidence/p17/paired.md) |

[下载后离线阅读](docs/running.md#单独阅读复核资料) · [复算实测记录](docs/evidence/p17/replay.md) · [源码快速启动](#从源码快速启动) · [开发计划](#开发计划)

<details>
<summary>P1.5 和 P1.6 的试用手册、录像与核对记录</summary>

P1.6 试用　[10 页手册](docs/evidence/p16/guide.pdf) · [13 章桌面演示](docs/evidence/p16/walkthrough.mp4) · [简中字幕](docs/evidence/p16/walkthrough.zh-CN.srt) · [本机模型复核](docs/evidence/p16/models.md) · [下载逐组记录](docs/evidence/p16/model-checks.html)

[两家公司公开披露核对](docs/evidence/p16/installed.md) · [从公告复制一列](docs/evidence/p16/excerpt.md) · [两条披露相差多少](docs/evidence/p16/README.md) · [七份试用文件](docs/evidence/p16/examples/README.md) · [中文公告模板](docs/evidence/p16/examples/disclosure-template.csv) · [安装说明](docs/running.md) · [GitHub 测试包](https://github.com/agtaguero/Stock/actions/workflows/application.yml?query=branch%3Afeature%2Fp1-validation)

按 **Ctrl K** 搜「归母净利润」，打开虚构文件 06，找到 CSV 第 2 行，点「逐项对照」。另选 07 作为 B，选它的第 2 行。A 选元，B 标有万元。确认每股收益单位后，查看折算为元的差值和换算前的原值。核对完成后收起即可，资料不会写入研究队列或发给模型。

[换一种科目名称](docs/evidence/p16/family.md) · [本机离线记录](docs/evidence/p16/model-family.html) · [连续读表与看盘](docs/evidence/p16/performance.md) · [八小时与逐秒回放](docs/evidence/p16/endurance.md)

开发核验　[双路数据能补上多少缺口](docs/evidence/p16/coverage.md) · [离线练习页](docs/evidence/p16/coverage.html) · [换一个科目名再试](tests/performance/README.md#换一个科目名再试)

P1.5 留档　[18 页试用手册](docs/evidence/p15/guide.pdf) · [79 秒演示](docs/evidence/p15/walkthrough.mp4) · [播放与整表核对](docs/evidence/p15/README.md)

[评审与安装版验证](docs/evidence/p15/README.md) · [四种本机模型组合](docs/evidence/p15/models.md) · [完整播放对比图](docs/evidence/p15/timing-full.html) · [两次八小时运行](docs/evidence/p15/endurance.md) · [模型逐组核对](docs/evidence/p15/model-checks.html) · [安装版轮换与重开](docs/evidence/p15/ubuntu.md) · [性能实测](docs/evidence/p15/performance.md) · [报表更正实例](docs/evidence/p15/installed-data.md#三个报告期的更正与舍入) · [13 组新旧界面](docs/evidence/p14/README.md) · [更新日志](CHANGELOG.md)

试用新版时，可按 **Ctrl K** 输入「整表核对」。依次选择样例 01 和 02，找到收盘差一分、前收缺项与单边记录。切换文件、按代码筛选或翻页均不改个人库。

</details>

## P1 · 跟着一份公告做研究

[P1.3 的 50 秒视频](docs/evidence/p1/walkthrough.mp4) · [单队手册](docs/evidence/p1/guide.pdf) · [开发与恢复](docs/p1-research.md) · [19 项对照](docs/evidence/p1/README.md) · [来源调研](docs/market-sourcing-p1.md)

1. 运行 `guanchao-stock-p1`，选择「体验演示」，按 `Ctrl 2` 切到「团队」，打开「研究后台」。
2. 只打开「研究」，其余权限保持关闭，点「启动演练」。如果想先留存设置，点「只保存」不会启动。
3. 等约十秒，打开「研究报告」。同一份三季报送达三次，只立一个课题。更正到达后复查一次。两版归母净利润由 22,150 万元变为 18,500 万元。展开证据可核对版本、单位和可用时刻。

![研究报告保留青禾制造原稿和更正后的复查](docs/evidence/p1/reports.png)

试试「模拟回答截断」和「模拟金额单位错误」。前者在核对前不会重发，后者记下模拟费用但拒绝采用错误结果。可在队列暂停或停止，查看日志、账单和操作回执。[恢复与关窗规则](docs/p1-research.md#权限位置和关闭行为) · [预留竞争与崩溃恢复](docs/evidence/p1/storage.md) · [两组各 360 轮复验](docs/evidence/p1/cycles.md) · [边研究边看盘的实测延迟](docs/evidence/p1/desktop.md)

## P0 · 首个看盘体验版

[早期 P0 试用手册 · PDF](docs/evidence/p0/guide.pdf) · [看盘与回看截图](docs/evidence/p0/README.md) · [性能报告](docs/evidence/p0/performance.md) · [P0 安装说明](https://github.com/agtaguero/Stock/blob/82e0abbe70e91f31753646b4336fc3571b2dc682/docs/running.md)

首次打开是空自选。点 **体验演示** 进入 13 只虚构股票的演示库。选「澄远动力」，按 **W** 展开解释，拖动月亮或点时间跳到 10:33:01。试着倒回两秒，比较这一分钟的成交量和当时已知的事件。

![观潮看盘，澄远动力的分时、成交量与盘口](docs/evidence/p0/market.png)

左下角的「数据」可生成日线与分钟历史、核验文件、复算收益和同分钟量比。「后台」可连接独立 HTTPS 服务。桌面和服务共用同一套接口。真实来源、物理桌面输入、多屏与后续 Windows、macOS 适配见[平台计划](docs/ROADMAP.md#platforms)和[验收手册](docs/p0-acceptance-1.0.0.md)。

[P1.4 连续八小时](docs/evidence/p14/ubuntu.md#endurance)核对了 480 轮操作、24 次重启和 96 次副窗开关，未加入后续版本的读表任务。

**P0 实测范围**　P0 安装包在 Ubuntu 虚拟显示中连续运行[超过 8 小时](docs/evidence/p0/performance.md#soak)。单独复测时，普通单窗切股、搜索、拖动的 P95 分别为 115、31、27 毫秒。启动、推送、重连和多窗仍有延迟，尚未验证实体桌面流畅度。建议先用单窗体验，按 `Ctrl+,` 打开外观设置，可勾选「减少动态效果」。

## 从源码快速启动

准备 Node.js 24、pnpm 11.25.0、Python 3.12 和 uv。在 `feature/p1-integration` 分支的仓库根目录和桌面会话中运行以下命令。

```bash
uv sync --frozen --group build --managed-python --python 3.12.16
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm dev
```

`pnpm dist:linux` 生成 Ubuntu amd64 的 `.deb`、Linux 后台 `.tar.gz` 与 `SHA256SUMS`。详见[构建与验证](docs/running.md#从源码运行与复验)。

开发时用 `pnpm ci:check` 检查格式、类型、模块、样例和离线页面。普通单工作区安装依赖时会启用[推送前检查](docs/ci-preflight.md)，已有钩子及共享工作区请查看安装说明。 [预检实测](docs/ci-preflight.md#预检实测)列出分组复用、依赖前拦截与[合并后清理](docs/development-agents-1.0.0.md#分支与合并)的复核方法。 [单组改动复验](docs/ci-preflight.md#只改一组的远程复验)记录 Python 或桌面检查在 GitHub 上分别复用时的执行范围。

用 `pnpm ci:health` 查看应用工作流最近 20 次首跑通过率、耗时和失败环节。遇到桌面测试失败，可以用[脱敏记录中的命令](docs/ci-diagnostics.md)在单独目录复测同一用例。

[双系统检查](docs/ci-diagnostics.md#双系统并行验收)将同一份构建交给 Ubuntu 24.04 和 22.04 并行安装。手动勾选的联网行情检查在两套系统离线验收通过后单独运行。普通 PR 只在工作区解包测试。

用 `pnpm ci:plan HEAD^ HEAD` 预览最近一次提交的[桌面回归范围](docs/ci-diagnostics.md#按改动选择桌面用例)。开发时只精简 Ubuntu 24.04 的部分 X11 用例。22.04 安装验收保留全量，手动运行和发布时两套系统都跑全量。

[开工准备](docs/p0-1.0.0.md#start)　·　[五步实施与分工](docs/p0-1.0.0.md#schedule)　·　[技术选型](docs/p0-architecture-1.0.0.md#stack)　·　[工程目录](docs/p0-architecture-1.0.0.md#tree)　·　[19 项验收与性能目标](docs/p0-acceptance-1.0.0.md)　·　[进度](docs/TODO.md#p0-steps)

## 开发计划

[首次请求的复验记录](docs/evidence/p19/requests.md)列出十类请求的校验行为、两轮启动计时和保留的性能代价。

[按需加载投研](docs/evidence/p19/pilot-start.md)后，40 对启动中有 36 对更早读完看盘资料。首次打开投研多等约 10 毫秒。

先交付不依赖 AI 的日常看盘，再接入自主研究、量化验证和模拟账户，最后验证总监调配与长期运行。计划分六个阶段，在 P0、P2、P3、P5 分别提供两次 Alpha、一次 Beta 和一次 RC。P1 和 P4 有独立的内部演示。

[六阶段计划](docs/development-1.0.0.md)　·　[主智能体与三个子智能体的 24 个工作包](docs/development-agents-1.0.0.md)　·　[96 项验收分配](docs/acceptance-map-1.0.0.md)　·　[进度清单](docs/TODO.md#delivery)

## 桌面设计已定稿

以 **4.1.1 原型和三条书面修订** 为准。打开下方设计档案，可按任务查找原图和修订所覆盖的页码。

[9 页定稿导读](docs/design/1.0.0/guide.pdf)　·　[前端设计总纲](docs/frontend-1.0.0.md)　·　[三条定稿修订](docs/design/1.0.0/revisions.md)　·　[设计稿与六张预览](docs/design/1.0.0/README.md)　·　[离线原型](docs/design/1.0.0/source/prototype-4.1.1.html)

[![观潮的日常看盘界面，取自第四版第 6 页](docs/design/1.0.0/preview/market.png)](docs/design/1.0.0/README.md)

下载原型 HTML 后用本地浏览器打开。按「看盘与回放」「选题与验证」「调权与停机」「离开一个月」走查。原型中的数据均为演示值。样本筛选、回执时刻和键盘焦点等已知偏差以书面修订为准。

| 想了解的场景 | 操作路径 |
| --- | --- |
| 盯盘、切股、回到当时 | [看盘与回放](docs/design/1.0.0/flows.md#market) |
| 团队自主选题、量化策略验证 | [选题与验证](docs/design/1.0.0/flows.md#research) |
| 模拟账户为什么这样调整 | [调权与停机](docs/design/1.0.0/flows.md#allocation) |
| 研究授权、月报和费用 | [离开一个月](docs/design/1.0.0/flows.md#month) |

## 产品与开发文档

| 关注点 | 阅读入口 |
| --- | --- |
| 产品架构与分期 | [总纲](docs/plan-1.0.0.md) · [路线图](docs/ROADMAP.md) · [开发清单](docs/TODO.md) |
| 桌面如何实现与复验 | [视觉与交互](docs/design/1.0.0/visual.md) · [桌面验收清单](docs/design/1.0.0/acceptance.md) |
| 团队如何独立研究，谁可以调权 | [团队自治与经理培养](docs/teams-1.0.0.md) · [考核、配置与模拟成交](docs/allocation-1.0.0.md) |
| 报价能用于哪些决策 | [行情与执行](docs/market-data-1.0.0.md) · [历史数据、授权与采购](docs/data-budget-1.0.0.md) |
| 模型如何分工和计费 | [模型、订阅与权限](docs/models-1.0.0.md) · [用量和费用试算](docs/model-budget-1.0.0.md) |
| 如何判断达到交付要求 | [分阶段验收](docs/checks-1.0.0.md) · [更新日志](CHANGELOG.md) |

## 下载与校验

[GitHub Actions](https://github.com/agtaguero/Stock/actions/workflows/design-docs.yml) 在文档更新时校验设计原件、打包当前提交中的 README、更新日志和全部文档，并检查 ZIP。解压后从 README.md 开始，P0 方案见 `docs/p0-1.0.0.md`，开发计划见 `docs/development-1.0.0.md`，原型见 `docs/design/1.0.0/source/prototype-4.1.1.html`。文档包保留 14 天，原件可随时按 Git 提交查找。

## 工程边界

[StockRadar](https://github.com/agtaguero/StockRadar) 保留为旧版参考。Stock 从 1.0.0 独立起版，独立管理应用标识、数据与后续发布。当前文档中的预算均为规划算例，不能据此开通服务。请勿提交个人账户资料、密钥、交易记录或未经许可的数据。
