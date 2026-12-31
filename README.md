# 观潮 · Stock

面向 A 股的本地桌面研究工具。可以按股票代码查询真实的沪深延迟行情，也可以导入自己的历史日线、核对公告，或用演示回放追溯研究依据。

**P1.9 行情与投研预览**　Ubuntu 22.04 和 24.04 LTS 共用一个 amd64 桌面包，另提供独立 Linux 后台，安装包未签名。无需行情账号或模型密钥。未接券商、真实交易和扣费服务。已有资料请先[备份再升级](docs/running.md#备份与恢复)。

[下载 Ubuntu 桌面安装包（amd64）](https://github.com/agtaguero/Stock/releases/download/v1.0.0-alpha.1.p1.9/guanchao-stock-p1-1.0.0-alpha.1.p1.9-linux-amd64.deb) · [GitHub Releases 与 SHA-256](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9) · [后续版本兼容要求](docs/ubuntu-releases.md)

**看真实行情**　主窗口点 **查看真实行情**，输入 6 位股票代码，点 **查询行情**。已有演示自选可按 Ctrl K 输入代码。免费源约 5 分钟更新一次，盘中可能更慢，请看行情日。点「体验演示」仍会打开虚构数据。只在手动查询或刷新时直连行情服务，限个人非商业研究。[功能边界、隐私与排查](docs/evidence/p18/README.md)

[运行与回退](docs/running.md) · [87 秒演示](docs/evidence/p17/walkthrough.mp4) · [中文字幕](docs/evidence/p17/walkthrough.zh-CN.srt) · [10 页手册](docs/evidence/p17/guide.pdf) · [14 组界面对照](docs/evidence/p17/review.md) · [更新日志](CHANGELOG.md)

**试 B 队和通知**　点 **投研演练**，或按 Ctrl K 搜「通知演练」。分别订阅 B 队的手机和邮件测试收件箱，点「一键回放」。比较提醒后 1、5、15、30 分钟的候选报价，查看部分成交、撤单和撤权。所有样例仅在本机演练，真实行情不会触发模型、消息或委托。

**升级前请备份。** P1.9 首次打开会把旧库升级到第 5 版。旧版回退请用升级前备份恢复到空目录。恢复投研副本后两种测试渠道都会关闭。

| 想先看什么 | 从这里开始 |
| --- | --- |
| 不安装，先核对一份文件 | 下载 [同股同日的单位与精度](docs/evidence/p17/precision.html)、[分钟与日线](docs/evidence/p17/minutes.html)、[日线与周线](docs/evidence/p17/weekly.html)、[现金分派](docs/evidence/p17/cash.html)或[单季利润](docs/evidence/p17/quarters.html)的 HTML 文件，用本机浏览器打开。五页都带虚构示例。 |
| 试用 Ubuntu 桌面 | 查看[22.04 与 24.04 安装实测和回退](docs/evidence/p19/installed.md)并下载 [P1.9 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9)。从空资料库点「查看真实行情」或「体验演示」，或打开[四个时刻的样例](apps/desktop/renderer/quotes/quote-template.csv)进行本机核对。 |
| 判断目前测到了哪一步 | 看[公开历史记录](docs/evidence/p17/public.md)、[本机选行](docs/evidence/p17/models.md)、[遇到歧义时的停选表现](docs/evidence/p17/abstention.md)、[两个模型同时选错的题](docs/evidence/p17/agreement.md)及[并发读表与看盘](docs/evidence/p17/performance.md)。真实双路行情观察仍为 0/5 个交易日。 |

## P1.9 · 行情依据、B 队与提醒延迟

**哪些资料能交给云端**　开发版「云端通道 → [资料权限](docs/evidence/p2/rights.md)」可以逐项看公告、行情、工具返回和摘要的使用范围。内置情景不授予真实外发权限。

**同一只股票，两份历史日线**　开发版手动查股后选[日线互核](docs/market-quotes-p19.md#history)，再点「查询TickFlow日线」。核对两家服务相同日期的开、高、低、收，缺行单列。不会替换原始报价或打开实时订阅。

**单独保留一个标的**　开发版「通知演练 → [试验保留范围](docs/evidence/p2/watch.md)」可看取消 B 队关注、断网和恢复副本对两路提醒的影响。使用独立虚构事件。

**不输股票代码也能看分布**　开发版点「查看真实行情 → [查询市场涨跌](docs/market-quotes-p19.md#breadth)」。上涨占比只按上涨、平盘、下跌三类计算。停牌与涨跌停另列，行情日期和时刻待核。

**项目开销**　开发版在「模拟月报 → [项目开销](docs/evidence/p2/project.md)」保留延迟对照的 −500 元虚构结果。另可临时录入自己的汇总数，核对与同风险基准的差额。退出页面清空。

**看两只股票的历史变化**　开发版在同一面板分别手动查询两只股票，选[同日对比](docs/market-quotes-p19.md#在开发版对比两只股票)，用左右键逐日查看。只比较共同日期范围内的历史原价，不补缺行。

**用量与费用**　开发版「投研演练 → [云端通道](docs/evidence/p2/usage.md)」能逐项看中断、迟到、失败和超限。试算与账单分开，全部使用合成记录，不消耗真实套餐。

**换任后如何核账**　开发版「投研演练 → 模拟月报 → [经理交接](docs/evidence/p2/terms.md)」可逐任查看原账户的持仓、冻结与收盘高点。旧判断仍归原作者，版本回退保留亏损。

[入门说明](docs/evidence/p19/README.md) · [桌面操作](docs/evidence/p19/desktop.md) · [试点规划](docs/team-following.md) · [进度与未完成项](docs/TODO.md#pilot) · [上一版 P1.8](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.8)

| 入口 | 本轮能验证什么 |
| --- | --- |
| [行情依据](docs/market-quotes-p19.md) | 区分交易日、前一条收盘和交易所昨收。可离线核对自有 CSV 的四个时刻、状态和复权，或按已保存的本机版本复查缺口。上游字段和独立性仍待核实，正式盘中比测 0/5。 |
| [投研演练](docs/pilot-research-p19.md) | B 队六个虚构样本扣费后 4.20%，未达到合成基准 5.00%，保留失败记录。测试各队资料隔离、独立复算和配额。三种云端协议使用固定回执，没有生产模型请求或本机回退。 |
| [通知演练](docs/team-following.md#delay) | 另一笔独立的虚构委托成交 700 股后撤销剩余 700 股。按最早确认送达的渠道计算延迟，未确认不补时间，已过期不再发送。 |
| [整表核对](tests/performance/inputs-p19.md) | 解析整份文件后复用差异索引。原生选择和页内构造文件分别检验，保留两条路径的独立证据。 |

**开发版行情**　[复权核对](docs/market-quotes-p19.md#basis)会在你点击查询后另取同一只股票的前复权日线。可按日期核对四价变化，原有报价和日 K 保持原价。两次查询同源。P1.9 公开安装包只查原价。

有自存日线或前复权因子表时，可以在开发版点[本机对照](docs/evidence/p2/quote-archive.md)。看查询前保存的版本、文件前收和状态，也可逐行复算历史价格。只在本机核对，不上传文件或修改原价。

**性能复查**　[分段计时](docs/evidence/p19/startup.md)列出源码后台的启动、首次使用和完整计算进程耗时。[安装版记录](docs/evidence/p19/performance.md)另列切股、拖动、查询和后台重启。

**提前查看 P2**　[下载单页到本地](docs/evidence/p2/lab.html)即可复核 92/98 的共同覆盖率、17 道共同题的配对正确率，以及两队争用同一批留出样本时的中断恢复。使用合成数据，独立于 P1.9 安装包。[运行方法和证据](docs/evidence/p2/README.md)

**在手机上试 B 队提醒**　下载[九种提醒情景](docs/evidence/p2/notices.html)后在本机浏览器打开。切到「只订阅邮件」，核对为什么晚 30 秒确认会改变第一个候选报价。再试「恢复副本已停发」。[预览操作](docs/evidence/p2/notices-page.md) · [两份 CSV 的同刻行情核对](docs/evidence/p2/audit.md) · [B 队滚动实验与 D 组复核](docs/evidence/p2/forward.md)。这些是开发分支的独立材料，未随 P1.9 打包。

**重放一个模拟月**　[20 个交易日与 100 个步骤](docs/evidence/p2/month.md)覆盖修订去重、限流、重启、缺席及总监查看时点。15 个席位有 12 份答卷，剔除一份受干预答卷后剩 11 份。这是同一研究的多次核对。

**六条新样本为什么只计五条**　在开发版「投研演练 → B 队实验」点[近 30 天](docs/evidence/p2/blind.md)，逐日看每条记录的观察进度。未满五个交易日的记录暂不计入。可回到旧实验复查四个重叠日和两种入场时点。

**总监没有按时提交**　开发版按 Ctrl K 搜「总监复核」。[切换 20 种固定情景](docs/evidence/p2/director.md)，查看有效版本、团队预算和组合上限。分别核对 B 队超时、主动空仓和原本没有权重的情况。

**次日只收到邮件**　开发版按 Ctrl K 搜「模拟月报」。[逐日对照五个账户](docs/evidence/p2/journey.md#desktop)，看看同样等一分钟，为什么能赶上买入却错过了卖出。可查持股、可卖数量和已扣费用。只读虚构样例，未接通真实通知或交易。

**手机收到了，邮件还没到**　开发版「通知演练」点「分步演练」，切到[消息预览](docs/evidence/p2/notices-page.md#desktop)。让手机先确认、邮件只受理，比较两边的内容。仅演练测试收件箱，不向外发送。

**云端服务断线后**　[查看三条通道的合成回执](docs/evidence/p2/recovery.md)。完整正文后还要查什么、哪些请求跨月仍待核、为什么不能重发。演练不需要登录，不会扣费或回退到本机模型。

**等一分钟会怎样**　下载[模拟成交演练页](docs/evidence/p2/execution.html)，切换本金和送达情景，查看买入、下一开市日卖出与逐笔费用。使用独立虚构数据。[规则和复核](docs/evidence/p2/execution.md) · [开发版双文件行情核对](docs/evidence/p2/audit.md#在开发版桌面核对)。P1.9 公开安装包保留单文件检查和原提醒算例。

**核对云端模型**　[套餐接入的 11 种情景](docs/evidence/p2/subscription.md)采用固定回执。只登录、额度不明、版本缺失或流式中断时不采纳结论，未调用个人套餐或付费 API。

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

[早期 P0 试用手册 · PDF](docs/evidence/p0/guide.pdf) · [看盘与回看截图](docs/evidence/p0/README.md) · [性能报告](docs/evidence/p0/performance.md) · [P0 安装说明](https://github.com/agtaguero/Stock/blob/feature/p0-core/docs/running.md)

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

[开工准备](docs/p0-1.0.0.md#start)　·　[五步实施与分工](docs/p0-1.0.0.md#schedule)　·　[技术选型](docs/p0-architecture-1.0.0.md#stack)　·　[工程目录](docs/p0-architecture-1.0.0.md#tree)　·　[19 项验收与性能目标](docs/p0-acceptance-1.0.0.md)　·　[进度](docs/TODO.md#p0-steps)

## 开发计划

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
