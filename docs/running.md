# 运行观潮 · P1.9.11 本机试用

Ubuntu 22.04 和 24.04 LTS 的 amd64 桌面共用同一份安装包。请下载 [P1.9.11 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.11)，核对[双系统升级说明](ubuntu-releases.md)与[随包校验值](https://github.com/agtaguero/Stock/releases/download/v1.0.0-alpha.1.p1.9.11/SHA256SUMS)。[试用指南](evidence/p19/patch11.md)列出适用的包名和范围。P1 的默认目录独立于 P0 和 StockRadar，默认不读取任何旧目录。[查看安装、升级与回退实测](releases/v1.0.0-alpha.1.p1.9.11-checks.md)。

[P1.7 手册](evidence/p17/guide.pdf) · [14 章桌面操作](evidence/p17/walkthrough.mp4) · [简中字幕](evidence/p17/walkthrough.zh-CN.srt) · [五条升级路径](evidence/p17/installed.md)

[P1.7 核对日线涨跌幅](evidence/p17/README.md) · [P1.6 公告摘录与对照](evidence/p16/README.md) · [P1.5 试用手册 · PDF](evidence/p15/guide.pdf) · [79 秒演示](evidence/p15/walkthrough.mp4) · [七份虚构样例](evidence/p16/examples/README.md) · [本机模型实测](evidence/p15/models.md) · [逐秒对比](evidence/p15/timing.html)

[P1.4 试用手册 · PDF](evidence/p14/guide.pdf) · [新旧画面对照](evidence/p14/README.md) · [导入文件](evidence/p14/data.md) · [核验模型](evidence/p14/models.md) · [P1.3 单队手册 · PDF](evidence/p1/guide.pdf) · [研究后台操作](p1-research.md) · [P1 验收与截图](evidence/p1/README.md) · [P0 看盘手册 · PDF](evidence/p0/guide.pdf) · [看盘与回看的实测截图](evidence/p0/README.md#clock) · [安装和原生输入](evidence/p0/README.md#platform) · [性能报告](evidence/p0/performance.md) · [真实来源状态](evidence/p0/sources.md)

## 第一次使用

个人看盘首页有「输入 6 位代码」时，按回车即可[查第一只股票](evidence/p19/first-quote.md)。已有收藏时可点「查询本页」。已装 P1.9.5 时也可按 Ctrl+Shift+K 查单只。

**升级前**　在旧版「后台 → 后台连接」创建备份后退出旧程序和后台。请单独保存备份。P1.9 至 P1.9.11 沿用第 5 版数据库。首次打开第 4 版旧资料库时会再生成一份升级前备份，并升级至第 5 版。若要回退，用旧程序将旧版备份还原到全新目录。不要让 P1.8 打开已经升级的资料库。

**新功能**　请在主窗口试用[两日行情、B 队个人复盘与云端用量](evidence/p19/patch9.md)。远端后台、副窗或回看期间请先切回本机主窗口和当前时间。只有免费手动行情查询需要访问行情源。云端协议、B 队研究和通知均可离线复查。

P1.8 起支持[真实行情查询](evidence/p18/README.md)。P1.7.1 仍可使用离线功能。在主窗口手动查询、刷新或查前复权时向 `api.ashareapi.com` 发送当前代码，多股查询会一起发送预览中的代码。查市场分布不发代码。向 `free-api.tickflow.org` 手动载入名录时只指定交易所与品种，搜索词留在本机。千日行情、日线互核与指数对照的每次手动查询只发送一只股票或一个指数的代码及查询参数。两家都可见网络地址。请按[服务条款](https://ashareapi.com/terms/)仅作个人非商业研究。该查询无需注册和密钥，不上传个人自选库，不向模型发送市场数据。

推荐从 [GitHub Releases](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.11) 下载[桌面安装包](https://github.com/agtaguero/Stock/releases/download/v1.0.0-alpha.1.p1.9.11/guanchao-stock-p1-1.0.0-alpha.1.p1.9.11-linux-amd64.deb)。该页提供对应 SHA-256 与安装命令。只需桌面时不用另装后台。单独下载的校验值以本次发布页为准，不要混用旧的本地构建记录。

先运行 `dpkg --print-architecture`。本轮仅提供 `amd64`，适用于 64 位 Intel 和 AMD 处理器。22.04 请选择 P1.9.11，[原 P1.7 包](evidence/p17/installed.md)要求较新系统库。遇到 `libc6 (>= 2.39)` 或 `libgtk-3-0t64` 缺失时，请核对包名，勿手工替换 libc 或混用两个系统的软件源。见[两版安装实测](evidence/p17/ubuntu-22.md)。

程序和独立后台以包内 README.txt 指定的提交为准。P1.7 手册的功能说明仍适用，命令与平台信息以此页为准。随附的 P1.6 与 P1.5 手册和演示保留各自版本的操作说明。若有旧版 P1，先在「后台 → 后台连接」创建备份，退出全部旧窗口和旧后台。

请用以 `guanchao-stock-p1-` 开头、版本为 `1.0.0-alpha.1.p1.9.11` 的包。早期 P1.1 的软件包名与 P0 相同，不要用它做双版本试用。P1.2 分开了安装位置，X11 的实际窗口标识仍与 P0 相同。P1.3 已分开 X11 标识。P1.4 至 P1.9.11 沿用 P1.3 的包名与资料目录。若要安装原来的 P0，参照 [P0 分支手册](https://github.com/agtaguero/Stock/blob/82e0abbe70e91f31753646b4336fc3571b2dc682/docs/running.md)。

1. 需要完整试用包时，从发布页下载 ZIP，解压后直接进行第二步。开发联调也可从 [应用构建](https://github.com/agtaguero/Stock/actions/workflows/application.yml?query=branch%3Afeature%2Fp1-integration) 选择 `feature/p1-integration` 对应提交的成功运行。登录 GitHub 后下载 `guanchao-ubuntu-amd64-提交号`，解压，保留同批文件。新版测试包包含 `README.txt`、`examples`、PDF、演示与离线对比页面，随附清单列明各文件的校验值。早期构建只有两个安装文件与 `SHA256SUMS`。测试包未签名，校验值用于检查文件是否与本次构建相符。
2. 在解压目录核对后安装。安装包自带 Electron、Python 服务和计算运行库。系统软件包管理器补齐中文字体等依赖，首次安装可能需要访问 Ubuntu 软件源。

```bash
sha256sum --check --strict SHA256SUMS &&
  sudo apt install ./guanchao-stock-p1-1.0.0-alpha.1.p1.9.11-linux-amd64.deb &&
  guanchao-stock-p1
```

   如果只下载了桌面包与清单，请改用下列命令。安装前必须看到对应的文件名和 `OK`。本机看盘不需要单独部署后台。

   ```bash
   grep -F '  guanchao-stock-p1-1.0.0-alpha.1.p1.9.11-linux-amd64.deb' SHA256SUMS | sha256sum --check --strict &&
     sudo apt install ./guanchao-stock-p1-1.0.0-alpha.1.p1.9.11-linux-amd64.deb &&
     guanchao-stock-p1
   ```

3. 以普通桌面用户运行。点 **查看真实行情**，输入沪深 A 股代码，点 **查询行情**。免费档约 5 分钟更新，未提供逐笔成交时刻。请先看行情日。[如何收藏、核对日期与排查连接](evidence/p18/README.md)。如需离线演练，进入空白个人库后可以直接搜索演示标的加入自选，也可以点击「体验演示」打开包含 13 只虚构股票的演示库。切换库不会合并两份自选和提醒。
4. 按 `Ctrl 2`，打开「研究后台」，只选择「研究」，点「启动演练」。约十秒后查看「研究报告」中的原版与更正。用「日志」确认没有重复立题。想试断线、暂停和模拟记账，可跟随[研究手册](p1-research.md#先走一遍)。按 `Esc` 关闭面板，按 `Ctrl 1` 返回看盘。
5. 选择「澄远动力」，按 `W`，点顶部时间。先看 10:32:59 的 5,598 手，再看 10:33:00 的 5,642 手。10:33:01 才显示提醒，10:33:05 才显示派工。按 `Alt` 加左右方向键逐秒移动。点击「回到现在」返回演示时钟。
6. 切到盘后 17:20。松云材料缺日线，应保留 23.54 元和分时图。白杉光学的只读委托已成 700 股、未成 700 股。切换北榆食品后不应再看到该委托。
7. 左下「数据」可生成或核验日线、分钟 Parquet 批次并复算。用「复算三日样本」检查 11 元均价、20% 区间收益与 8.06 倍同分钟量比。最近复算记录保留输入版本、参数、耗时和进程峰值内存。「质量检查」说明报价冲突、无许可、时钟、限额及修订等样本。
8. 在「质量检查」按左右键逐笔查看 14 次模拟输入。第 3 笔展示迟到报价，第 4～7 笔展示限流、备用源超时及恢复。第 8 笔在 10:00:18 补录 10:00:06 的 10.01 元，仍显示此前可用的 10.04 元。向左一步只见当时收到的内容。第 9～11 笔依次区分缺价、状态未知与确认停牌。这组数据与看盘时钟隔离，不更改自选或提醒。
9. 「打开行情负载检查」使用单独的 5,000 条合成报价、前 100 只各 50 根历史和 300 只临时自选。点击「每秒刷新」从 14:32:08 播放 10 分钟，每轮只读取 5,000 个分单位价格与序号、时钟和数据版本。滚动、搜索、移除星标后仍可暂停、继续。顺序、时点或数量错误时停在上一轮并提供重试。临时自选和播放位置随窗口关闭清除。压力计算固定复算初始报价和历史收盘值，其他合成字段仅用于绘制测试。

| 操作 | 键盘 |
| --- | --- |
| 全局搜索、外观与快捷键 | `Ctrl K`、`Ctrl ,` |
| 看盘、团队、实验、账户 | `Ctrl 1` 到 `Ctrl 4` |
| 上下切股、左右移动一分钟 | `↑` `↓`、`←` `→` |
| 解释、比较、逐层返回 | `W`、`空格`、`Esc` |

在「团队」点「查看当日简报」，从澄远动力的提醒进入回看。打开详情时先按一次 `Esc` 关闭详情，再按一次退出回看，焦点回到简报的原按钮。「回到现在」会留在当前工作区。

核对一次性提醒时，先在澄远动力的 14:32:08 画面添加「成交量上穿 22231601 股」，保留「仅首次穿越」。播放到 14:32:16 后暂停，打开提醒可看到上次触发时间和「单次提醒已结束」。重新播放相同片段不会增加第二条记录。最近记录最多展示 50 条，规则旁的上次触发时间单独从完整记录读取。回看只列出该库截至当时已收到的提醒。

检查涨停时，先在澄远动力的顶部时间中输入 `11:20:08`，点「开始回看」，选择「盘口」，再切到晨屿科技。价格应为 20.24 元，涨幅 10%，分时尺度会从 ±3% 换到 ±10%。此时只显示买盘，卖盘无报价。切回澄远动力时，昨收水平线保持原位。

核对披露时点时，在演示库打开「青禾制造 → 资料 → 查看资料来源」。三季报归母净利润更正于 11:12:00 披露，11:12:03 收到，11:12:08 校验可用。点「回看更正前」，11:12:07 仍见 2.22 亿元，前进一步才见 1.85 亿元。按 `Esc` 还原资料来源和原来的按钮。点击公告「股东大会资料目录」，披露日期只有 12 月 28 日。12 月 29 日 09:30:05 是目录校验完成时间，不能据此推断披露的具体时分。样本不含原文。

演示交易日为 2026-12-29，统一上海时间。演示时钟可以暂停。只在播放过程中检查模拟越线。当前数据集 `demo-20261229-v3` 包含晨屿科技的涨停区间和青禾制造的版本记录。内部早期 v1、v2 样本分开识别，旧数据集的测试提醒记录不会混入当前时钟。请配套使用同批桌面与后台。回看没有实际通知、网络行情、真实委托、自动研究或模型费用。团队、实验与账户原有演示事件仍为只读。研究后台由单独授权的离线计划驱动，两套时钟互不推进。

## P1.9.11 新增入口

[试用指南](evidence/p19/patch11.md)说明怎样对照同一页收藏、从日线缺报定位到两端和复核分时区间。投研演练新增云端团队交接、邮件重试和本人逐笔成交复盘，全部使用本机演练数据。

## P1.9.10 缩窗切页

在外观里选 130% 字号，窗口缩小时直接按 Ctrl+2 进入团队页。侧栏收起后，主区应使用整行宽度。选中股票时按 W 打开解释面板。详见[两档字号与侧栏宽度](evidence/p19/patch10.md)。

## P1.9.9 新增入口

在「沪深收盘表」查完一天后点「另查前日」，再自行决定是否分别请求两份因子。单只股票的「盘后分时」可固定起点后按 1、5、15、30 分钟核对。先看日期，勿用历史格代替即时行情。见[入口与限制](evidence/p19/patch9.md)。

解压试用包，双击 `00-START.html`。浏览器中选「提醒与送达」可查看两路回执和本人决定，选「云端模型」可核对合成回执。查实际行情仍需安装桌面版。

## P1.9.8 新增入口

从个人库的「看盘」直接查快照，或用「按名称找代码」「沪深收盘表」。空白首页可按回车查原价日线。有收藏时展开「单只快照」选一只。只在确认后向所选服务发送代码、市场或日期。来源可能缓存，使用前看行情日。详见[个人行情与快捷入口](evidence/p19/patch8.md)。

在首页点「B 队提醒延迟」查看四档候选。在「投研演练 → 通知演练 → 关窗与重连」点「送达还是获证」，或在手机上打开完整 ZIP 中的 `Stock-P2-background.html`。不连接真实渠道。

## P1.9.7 新增入口

按 **Ctrl+Shift+K** 输入一只股票，按「查询个股快照」手查来源标记。另查主日线后可看「盘后分时」和「昨收核对」。前两项数据来自赢麻了开放平台，另查昨收和因子时访问发财树。来源可见网络地址及发送的代码和文件或日期参数。仅限个人非商业研究。无自动刷新或行情分发。

「投研演练」可核对 A 队更正、C 队反证、B 队委托全程和首批试运行。见[图文指南与十七个便携页面](evidence/p19/patch7.md)。

## P1.9.6 新增入口

- **看盘首页**　未收藏时输入代码后按回车。已有收藏则点「查询本页」，稍后「刷新本页 → [与上次比较](evidence/p19/watch-refresh.md)」。
- **两种前复权**　在「查看真实行情 → 千日行情」手查两种口径，点「复权比例」，另选「[对照另一家的前复权](evidence/p19/paired-basis.md)」。点「查询这两天的前复权」才向另一家发送代码和日期。派现金额留在本机。
- **投研演练**　在「B 队实验 → [同分怎么选](evidence/p2/tied-sample.md)」看第 40 名。打开「总监复核 → [B 队最后一秒](evidence/p2/team-deadline.md)」改变反证计量时间。用「团队隔离 → [机动额度](evidence/p2/team-limits.md)」检查总监和各团队能用几次。
- **两路提醒**　在「模拟月报 → 第二路提醒 → [何时看到](evidence/p2/read-times.md)」比较手机和邮件送达、获证、本人看到与记下的时间。同一计划只计算一次，过期不追补。

[图文指南与十六个便携页面](evidence/p19/patch6.md)

## P1.9.5 新增入口

- **看盘首页**　个人库按 Ctrl+Shift+K 输入代码，点星形收藏后按 Esc，选择「我的行情 → [查询本页](evidence/p19/favorites.md)」。每页最多五只。先看每一行的行情日，点日期展开[相邻三周安排](evidence/p19/session-days.md)。重开软件需手查。
- **日线互核**　单股查询后，选择「日线互核 → 查询TickFlow日线 → [核对成交量与成交额](evidence/p19/day-activity.md)」。逐日核对两家原数。两家会看到所查代码和网络地址。仅限个人非商业研究。
- **提醒复盘**　在行情窗口「核对行情文件 → 盘口与提醒延迟」试用[B 队迟到证明](evidence/p2/book-proof.md)。在「投研演练 → 模拟月报」比较[跨日提醒](evidence/p2/overnight.md)对节后可卖量的影响。
- **同题复核**　在「投研演练 → 云端通道」查看[三路合成答卷](evidence/p2/benchmark.md)。完整试用包中的 21 号样例也可交给同名离线页。未接入生产模型、真实外发或实盘交易。

[图文指南与十三个便携页面](evidence/p19/patch5.md)

## P1.9.4 新增入口

- **收盘概览**　按 Ctrl+Shift+K 打开行情。分别点查[指数与成交额、涨跌家数](evidence/p19/market-close.md)，两份回复的数据日可能不同。上证指数或创业板指的历史日线另查，已有同日结果时可核对三个点位差额。
- **投研演练**　在「B 队实验」[复核四张跨年日线](evidence/p2/year-review.md)。在「模拟月报」比较[同秒申请占款](evidence/p2/shared-book.md)，切换等待时长比较两路提醒。关窗后重连的模拟消息和日报分别核对。均未连接实际推送或交易账户。
- **研究账单**　研究后台按任务列出模拟尝试和费用。要在本机试算自己整理的去标识费用表，在「投研演练 → 云端通道 → 用量月报 → [多次尝试](evidence/p2/attempts.md)」选择本人表格。不接受原始账单或账号、凭证。
- **完整试用包**　[十一份便携页面](evidence/p19/patch4.md)可分别复制。15 至 18 号虚构样例为三张候选日线和一张对照，19、20 号是同一计划的两份费用快照。

## P1.9.3 新增入口

- **Ctrl+Shift+K**　主窗口正在核对本机资料时也可打开行情。点[千日行情](evidence/p19/long-history.md)，分别查个股的原价与比例前复权，再逐日切换开、高、低、收。只查看大盘和个股的日、周、月 K 时可选[指数对照](evidence/p19/candles.md)。
- **本机文件**　选择[五分钟 CSV](evidence/p19/five-minute.md)核对缺段。查看[日线文件中的前收与停牌状态](evidence/p19/daily-proof.md)先查一只个股。「核对行情文件」还可以[检查盘中时效](evidence/p2/freshness.md)。
- **投研演练**　打开「模拟月报 → [季度复盘](evidence/p2/quarter.md)」，比较假设等待 30 分钟导致漏卖后四种[买前仓位检查](evidence/p2/cap-trial.md)。云端通道和通知演练可检查中断后的额度、复算、日报和周报。没有真实调用或发送。
- **完整试用包**　[八个便携 HTML](evidence/p19/patch3.md)可逐个复制。新增本机五分钟查看器、20 笔提醒复盘、季度复盘。季度个人页的日结、开销模板需本人填入合规数据。12、13 号合成计划和观察表作为演练，请勿视作本人记录。

## P1.9.2 新增入口

- **查看真实行情**　[按名称找代码](market-quotes-p19.md#names)可先载入一地名录，在本机查简称，选中只填代码。[多股查询](market-quotes-p19.md#group)先检查 2 至 5 只股票的清单，点「一次查询」才发送。某只缺报时查看提示，不拿旧价格补齐。
- **指数对照**　分别查股票和指数，查看[共同历史交易日的收盘变化](market-quotes-p19.md#index)。注意上证指数 `000001.SH` 和深市个股 `000001.SZ` 的市场不同。当天的报价不参与。
- **团队**　点「体验演示」，切到收盘后，按 Ctrl+2 进入「团队 → 从哪里来 → 四队独立意见」，[回放四队观点的公开时间](evidence/p2/seals.md)。在「投研演练」内另有[岗位预检](evidence/p2/routing.md)和[B 队自研工具复核](evidence/p2/impact.md)。这些页面使用虚构案例。
- **完整试用包**　先在电脑解压。五个独立 HTML 都能单独拷贝，新增 [Stock-P2-book.html](evidence/p2/book.md) 和 [Stock-P2-transport.html](evidence/p2/transport.md)。前者可随附 `examples/11-fictional-book.csv`，后者可保存演练邮件到本机。两者均不连接通知账户。

## P1.9.1 新增入口

[图文操作](evidence/p19/patch.md)包含完整的查股和 B 队演练步骤。只需看两家相同日期的差异时，先手动查股，再点「日线互核 → 查询TickFlow日线」。无需添加股票也可查市场涨跌。当前提醒、云端通道与量化团队仍使用虚构样例。

完整试用包另含三份 P2 网页。在本机浏览器打开 `Stock-P2-notices.html` 试两路消息，`Stock-P2-execution.html` 复查模拟成交，`Stock-P2-lab.html` 查看配对和样本隔离。无需启动观潮或授权账户。

## P1.9 试用路径

- **行情核对**　打开「查看真实行情 → 核对行情文件」，可以直接选合成模板。文件只在本机检查，行情数据不发给模型或云端服务。已有本机历史日线时可展开「核对当时可见的数据」，按版本或更早的上海时间复查。
- **研究与通知**　在主窗点「投研演练」，或按 Ctrl K 搜「样本外」「团队隔离」「云端通道」「通知演练」。B 队研究样例失败，没有生成委托。通知页另用独立模拟计划复核延迟。详见[四个分区的操作说明](evidence/p19/desktop.md)。
- **恢复与撤权**　投研操作保存在本机。重启保留修订和待核状态，恢复到新目录时生成新的副本标识并关闭所有测试订阅。已确认的历史消息仍可查看。无实际手机推送或邮件发送。

## P1.7 试用路径

试用包交付后另附[纯现金分派核对工具](evidence/p17/cash.html)。下载本地副本后，从「样例 08」开始，再按[实施公告练习](evidence/p17/cash.md)核对每股金额。该页不写入桌面，也不推断个股权益。

用本地浏览器打开 `Stock-P1.7-minutes.html`，可用[分钟线核对页](evidence/p17/minutes.md)复核已有 CSV。练习下载在页底，先选分钟文件，再选日线。此页不直接写入观潮。

打开 `Stock-P1.7-memory.html`，在「安装版复测」选显示窗口内存，依次看 1,080 对、1,200 对和停读 60 秒。原始计时与试验构建分开统计，见[复测记录](evidence/p17/memory.md#安装版复测)。

直接在本地浏览器打开 `Stock-P1.7-models.html` 可查看[虚构目录上的四种提示与行号顺序](evidence/p17/models.md)。`Stock-P1.7-models.csv` 提供筛选前的 1,536 次明细。报告只读，不启动模型服务。

无需安装就能看[14 组原型与两版实装](evidence/p17/review.md)。用浏览器打开包内的 `Stock-P1.7-review.html`，选第 11 组，切换筛选前后，核对同名样本的编号和日期。

在试用资料库打开 [08 日线示例](evidence/p17/examples/08-fictional-reference.csv)。按[三条数据的说明](evidence/p17/examples/README.md)展开「对照文件值和重算值」，检查文件前收与涨跌幅。对照明细按原文件顺序展示最先出现的六条数值差异，每条分别列出文件值与计算结果。此样例故意加入错误，核对后关闭预览即可。中文公告摘录的[三种归母表头](evidence/p17/README.md#另一处改动涉及利润表的归母列)选一个，重复使用时会提示修正。

[09 对照文件](evidence/p17/examples/09-fictional-crosscheck.csv)与 08 使用两种格式。选择「整表核对」，A 选 08，B 选 09。检查三条共同成交、两条七项一致和一条共同缺前收。两份来源提示分别列出。

## P1.6 试用路径

[十页手册](evidence/p16/guide.pdf)从虚构表格开始，第 5 页可直接用两份练习文件，第 10 页列出安装与回退方式。另有[带章节的屏幕演示](evidence/p16/walkthrough.mp4)和[简体中文字幕](evidence/p16/walkthrough.zh-CN.srt)。查看[本机模型核验](evidence/p16/models.md)无需运行模型。

- **对照两条公告。** 先用[虚构的 06 和 07](evidence/p16/examples/README.md)确认同一文件和跨文件对照的差值一致。再使用[中文空模板](evidence/p16/examples/disclosure-template.csv)填入有权使用的摘录，逐项核对原单位、公告日与报表范围。
- **核验全称辨认。** 仅限已有可信、完全离线且不转发的本机模型服务，任务默认关闭。「全称辨认」用两份虚构目录核对科目全称与行号。真实文件不进入推理。

- **只读核对文件。** 用 `Ctrl K` 搜「整表核对」试用[两份日线](evidence/p15/README.md#整表核对)，或者搜「利润表」试用[合成文件 06](evidence/p15/income.md)。两项操作均不写个人库。

- **还原一笔没买的原因。** 点击演示时间，选择「收盘后 17:20」。选澄远动力按 `W`，从右栏「去实验查看成本」核对毛收益、三笔费用和基准。点「试算打平点」只改临时假设。在「样本」选择「时间待核 2」，核对 L081 的日期、收益、金圈和表格行。
- **沿时间线回看。** 选澄远动力，在 10:33:05 按 `Ctrl 2`。按 `Shift + →` 依次前往 10:34:08、14:24、15:20、16:20 和 17:20。往回同样保留团队视图。按 `Ctrl K` 搜「放量」只查当前可见记录。点 B 队结论可跳到实验结果。
- **核对实际仓位。** 按 `Ctrl 4`，换到白杉光学。回看 14:08:59 和 14:09:00，观察持股从 1,200 变为 1,900 股，现金只减少一次。四个工作区的资料均为演示记录。单队研究后台有单独的开始和停止操作。
- **比较行情。** 日 K 默认最近 80 根。滚轮缩放、拖动平移，切换证券后再回来检查视野。点「比较 → 四股演示」，单击图例锁定，重复单击或按 `Esc` 解锁。图例、端点与下方表格使用同一组名称。[计算口径](evidence/p14/charts.md)
- **单独试用文件。** 按[示例文件说明](evidence/p14/examples/README.md)另开临时库。首次点击「导入本机日线」，或用个人库左下角「本机历史日线」。依次预览并保存示例 01、02，再切回 #1 核对 #2。个人数据留在本机。自己使用时只选择有权在本机查看的文件。文件中的证券不会加入演示自选，也不会触发行情提醒。
- **手动核验本机模型。** 主窗 `Ctrl K` 可搜「本机接入」、Ollama 或 llama.cpp。进入「模型核验」后仍要单独点击按钮才会发起请求。程序只访问回环地址，发出两份专用虚构样例。未安装本机模型时可跳过。独立后台和副窗不提供本机文件与模型接口。

## 同时试用与换版

P0 的命令是 `guanchao-stock`，用户目录名为 `GuanchaoStock`。P1.9.11 的命令是 `guanchao-stock-p1`，用户目录名为 `GuanchaoStock-P1`。分别使用默认目录即可[同时试用](../tests/platform/README.md#p0-和-p1-同时启动)。若手工指定环境变量或独立后台，分别使用不同的资料库目录、端口与服务凭据。

P1.9 至 P1.9.11 使用第 5 版数据库，新增演练记录、研究快照与恢复副本标识。P1.4 至 P1.8 使用第 4 版。在 P1.6 用临时库分别验证 P0 第 2 版、P1.3 第 3 版、P1.4 及 P1.5 第 4 版的[升级和原备份回退](evidence/p16/installed.md#安装共存与回退)。升级前备份旧资料，避免将 P0 用户目录指定为 P1 的工作区。若曾运行 P1.1，它已使用 `GuanchaoStock-P1` 目录。换新包时先停止旧进程并备份 P1 数据。若需恢复 P0 程序，按原分支手册重新安装 P0 包。

同为 1.0.0-alpha.1.p1.9.11 的联调包可能有不同提交和校验值。先核对新包所在目录的 `SHA256SUMS`，不要混用两批文件。若装过早先的预览，在「后台」创建并保留备份，然后退出所有观潮窗口，确认本机后台已结束。在安装依赖均已就绪的机器上，同一版本号需要明确重装。

```bash
grep -F '  guanchao-stock-p1-1.0.0-alpha.1.p1.9.11-linux-amd64.deb' SHA256SUMS | sha256sum --check --strict &&
  sudo dpkg -i ./guanchao-stock-p1-1.0.0-alpha.1.p1.9.11-linux-amd64.deb
```

重新启动后先核对分组顺序、最后保存的提醒和历史批次。遇到校验告警时保留两版包与原数据，按下方步骤恢复到空目录。若要回退，使用原包配套的备份。独立后台同样先备份并退出，在新的空目录解压，保留旧程序和原数据。

P0 历史测试曾分别验证 `d8c6a47` → `fe43fab`、`fe43fab` → `0c6c137` 的同版本覆盖安装与单独还原，范围限于本工程的演示数据。旧工程 StockRadar 不参与此过程。

## 目录与故障排查

- 程序安装到 `/opt/guanchao-stock-p1`。默认桌面用户目录为 `${XDG_CONFIG_HOME:-$HOME/.config}/GuanchaoStock-P1`，开发测试可显式指定独立的 `GUANCHAO_HOME`。本机后台根目录是其中的 `local/`，个人外观设置由桌面用户保存。关闭主窗时，获准关窗继续的本机计划仍可执行，任务结束或等待核对时退出。明确退出程序会关闭本机服务。
- 已确认的本机日线版本和行数据随主库备份，不保存文件路径和原始文件内容。保留自己的原始文件，按个人资料保护数据库及备份。后台使用 `database/stock.sqlite3` 和 `market/` 中已发布的 Parquet。数据库以 WAL 模式工作，必须放在本机文件系统。请勿单独复制运行中的主数据库文件。异常中断后重开，按已提交的批次核验。避免多个服务共用一个目录。
- 找不到中文字体时检查 `fonts-noto-cjk`。打开窗口却无法读取资料时，先检查目录权限、磁盘空间和本机服务是否已占用目录。连接失败时可从「后台设置」重试或切换。
- 若系统报告 Chromium 命名空间或沙箱错误，核对发行版、自定义安全策略及安装包完整性。保留系统和应用的沙箱设置。容器内测试所用开关仅供隔离测试。
- 启动时会先核对本机资料。P0 在其测试机上部分启动超过 5 秒。等「从第一只自选股开始」或已保存的自选出现后，再用 Ctrl+K 检索。图表换尺不流畅时，按 `Ctrl+,` 打开「外观与快捷键」并勾选「减少动态效果」。回填或复算期间可先关闭副窗，参见[三窗复测](evidence/p0/performance.md#mixed)。
- Linux Wayland 只剩一块屏幕时，副窗可能转到其他工作区或窗口边缘外。先从主窗左侧进入「多屏与副窗」，按证券、时刻和联动方式选中「找回副窗」。副窗可见但缩放不符时也可以点「重新适配副窗」。重开看盘会重置其他视图和阅读位置。见[操作步骤与验证边界](evidence/p17/displays.md)。尚未验证物理热插拔。
- Ubuntu 22.04 使用 Sway 1.7 时，125% 的[虚拟输出](evidence/p17/ubuntu-22.md#双屏与缩放)向应用报告了 200%。在同类环境遇到缩放异常时可先选择 100% 或 200%。
- 卸载 `sudo apt remove guanchao-stock-p1` 会移除程序并保留用户数据。回退前先退出桌面并备份整个新用户目录。以空的独立目录试用此前版本。较旧服务会拒绝更高数据库版本，不用旧服务直接覆盖新库。

### 备份与恢复

在左下角「后台」打开「后台连接」，点「创建备份」。程序从 SQLite 取一致性快照，按已提交清单复制历史批次，并逐份核对校验值。成功后会显示所在服务的相对目录 `backups/…`。连接独立服务时，文件保存在服务器。升级旧版**观潮**数据库前也会先创建 `before-upgrade` 快照。这里的旧版只指新版工程自己的数据库修订。

备份包含研究计划、模拟账单、日志、报告、自选、提醒和回执、复算记录、已发布历史及 `guanchao-backup.json`。应用外观、服务器密钥、临时数据和其他用户文件均不在备份中。请另存一份到自己控制的独立介质。只从可信来源恢复，目录中的校验值只能检查一致性。恢复操作只写到全新目录，不能直接覆盖当前资料库。

下面的例子演示本机安装版在线备份和隔离恢复。示例使用默认用户目录。若启动时指定了 `GUANCHAO_HOME`，以「后台连接」显示的实际数据目录为准。

```bash
umask 077
server=/opt/guanchao-stock-p1/resources/backend/stock-server
current="${GUANCHAO_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/GuanchaoStock-P1}/local"
backup="$HOME/GuanchaoBackups/$(date -u +%Y%m%dT%H%M%SZ)"
restored="$HOME/GuanchaoRestored/$(date -u +%Y%m%dT%H%M%SZ)"
"$server" --data-dir "$current" --backup-to "$backup" &&
  "$server" --restore-from "$backup" --data-dir "$restored/local" &&
  GUANCHAO_HOME="$restored" guanchao-stock-p1
```

P1 恢复副本首次打开时会撤销当前研究授权。核对计划与账单、分组、提醒和历史批次后再决定是否长期使用新目录。原数据不受影响。独立服务可使用同样的两个维护参数，将 `server` 改成解压后的可执行文件，并让服务启动参数指向还原好的目录。维护命令不需要监听端口、证书或服务密钥。

## 独立 Linux 后台

无图形界面的 Ubuntu 22.04 或 24.04 amd64 可使用普通受限用户运行。独立后台依赖系统的 `libc6`（2.35 起）、`libstdc++6`（GCC 12 起）与 `libgcc-s1`。请从单独的空目录解压，避免与 P0 的同名可执行文件混用。解压服务包后应始终保留同级 `_internal/`。将数据和凭据放在安装目录外。以下命令在首次部署时运行一次，`umask` 限制本用户以外的读取。

```bash
grep -F '  stock-server-1.0.0-alpha.1.p1.9.11-linux-amd64.tar.gz' SHA256SUMS | sha256sum --check --strict &&
  tar -xzf stock-server-1.0.0-alpha.1.p1.9.11-linux-amd64.tar.gz
```

确认校验和解压均成功，再从同一目录初始化。若校验失败请重新取同批安装包和清单。

```bash
umask 077
mkdir -p "$HOME/.config/guanchao-server-p1" "$HOME/.local/share/guanchao-server-p1"
token_file="$HOME/.config/guanchao-server-p1/token"
if [ ! -e "$token_file" ]; then openssl rand -hex 32 > "$token_file"; fi
chmod 600 "$token_file"
./stock-server/stock-server --data-dir "$HOME/.local/share/guanchao-server-p1" --token-file "$token_file" --port 9219
```

此例监听 `127.0.0.1:9219`，为 P0 留出默认端口 9218。省略 `--port` 时仍用 9218。首行输出协议、实例、端口和版本。健康检查、业务接口、订阅均需 `Authorization: Bearer`。不要把密钥放进 URL、日志、构建产物或 Git。远端可由同机私有反向代理终止 HTTPS，并将 `/v1/` 与 `/v1/stream` 升级头转到本机服务。也可以由后台直接持有与主机名匹配的有效证书。

```bash
./stock-server/stock-server --data-dir "$HOME/.local/share/guanchao-server-p1" \
  --token-file "$HOME/.config/guanchao-server-p1/token" \
  --host "$PRIVATE_IPV4" --port 9219 --cert "$FULLCHAIN_PEM" --key "$KEY_PEM"
```

上面三个变量分别为本机受限网络地址、证书链与私钥路径。通过防火墙限制访问范围。服务是单用户模式，同一密钥拥有整个资料库的读写权限。桌面在「数据中心 → 后台连接」输入可信的 HTTPS 根地址和密钥。远程连接使用 HTTPS 与 WSS，校验证书和实例。可用系统密钥环时可选择保存，否则只在当前会话保留。切换时关闭副窗并重载，远程断线不会把当前请求转到本机。退出桌面不会终止独立服务。关窗后的研究取决于该独立服务已确认的授权。请在切换前查询并按需停止原计划。

## 从源码运行与复验

需要 Node.js 24、pnpm 11.25.0、Python 3.12、uv 和 Ubuntu 桌面系统依赖。构建还需要 `binutils` 中的 `readelf`，TLS 回归需要 `openssl`。Electron 安装器按已锁定版本下载并校验二进制。设置代理的环境可为 Node 24 启用 `NODE_USE_ENV_PROXY=1`。

```bash
uv sync --frozen --group build --managed-python --python 3.12.16
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm dev
```

检查打包程序的 X11 窗口标识时还需安装 Ubuntu 的 `x11-utils`，使用 `xprop` 核对实际显示的窗口。后端源入口为 `uv run python -m apps.server`，参数同独立包。主进程只派发固定操作，子进程不接收服务密钥。修改 HTTP 或推送字段后运行 `pnpm contracts`，一并提交生成结果。项目运行数据和构建产物均已排除在 Git 外。

```bash
.venv/bin/ruff check apps/server services packages/contracts tests infrastructure
.venv/bin/ruff format --check apps/server services packages/contracts tests infrastructure
.venv/bin/pyright
.venv/bin/pytest -q
pnpm contracts:check
pnpm format:check
pnpm test
pnpm build
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' pnpm test:e2e
pnpm dist:linux
(cd release && sha256sum --check --strict SHA256SUMS)
```

请用与 CI 一致的 uv 托管 Python，避免带入构建机的系统库。桌面与后台在压包前会[检查原生组件](../infrastructure/packaging/check_abi.py)。逐个核对 ELF 文件是否为 64 位、小端的 x86-64 架构，再核对运行库版本是否符合 Ubuntu 22.04 的上限。即使文件没有扩展名或没有带版本号的依赖，也要检查架构。打包时会用临时证书启动独立 HTTPS 后台，校验主机名、拒绝无密钥访问并核对服务身份。不能通过这一步时请检查运行库来源、OpenSSL 和文件权限，保留证书验证。

`pnpm dist:linux` 从当前工作树生成两个未签名内部包。随包附有桌面依赖、字体、Chromium 与 Python 运行库的许可文本。GitHub Actions 在 Ubuntu 24.04 上构建并验证，在 Ubuntu 22.04 上下载同一次运行产出的试用包，再核对清单、安装及[验证独立后台](../tests/platform/ubuntu-package.sh)。推送检查以普通用户验证 Chromium 沙箱和应用交互，结束后卸载。拉取请求仅在工作区解包运行。Actions 内部产物保留 7 天。预览和正式版本使用[双系统发布流程](ubuntu-releases.md)手动发布，GitHub Releases 附件独立保留。真实交易日、真机、多屏和辅助技术按[验收手册](p0-acceptance-1.0.0.md)另外留证。混合负载计时见[采集说明](../tests/performance/README.md)。另可在独立测试系统做[系统输入、辅助功能及三种显示会话检查](../tests/platform/README.md)。

GitHub 的临时构建机用[下载脚本](../infrastructure/development/ubuntu-dependencies.sh)准备虚拟屏幕、系统库及 Pandoc。应用构建和文档构建都检查离线说明页。先用运行器配置的源，更新索引和下载包分别限时 90 秒和 150 秒。任一失败后只用对应系统的官方归档与安全更新源再试一次，见 [Jammy](../infrastructure/development/ubuntu-jammy.sources) 和 [Noble](../infrastructure/development/ubuntu-noble.sources)，分别限时 120 秒和 240 秒。使用系统自带的 Ubuntu 归档签名密钥，不改写系统源。下载齐全后才离线安装，安装失败直接报告。此步骤只涉及临时构建机，不会在应用启动时执行。

如需在干净检出的 P1.9.11 提交上重建完整试用目录，先完成上面的打包，再运行下面的命令。构建提交号必须与安装文件对应。输出目录须尚不存在，另存使用 `--output` 指定新目录。

```bash
.venv/bin/python infrastructure/packaging/preview.py "$(git rev-parse HEAD)"
(cd build/preview && sha256sum --check --strict SHA256SUMS)
```

[试用包组装工具](../infrastructure/packaging/preview.py)先核验两份安装文件，再按固定清单加入教程、合成文件和已记录的测试结果。不会扫描本机资料目录，也不打包模型权重。安装与操作见 `README.txt`。每份随附文件都列入校验清单。摘录助手、本机模型复核、播放计时与界面对比四个 HTML 文件均可从解压目录直接打开。仓库里的 HTML 需先下载到本机才能交互。

## 单独阅读复核资料

在 [GitHub 文档构建](https://github.com/agtaguero/Stock/actions/workflows/design-docs.yml?query=branch%3Afeature%2Fp1-integration)中选择一次成功运行，查看底部附件。离线复核包为 `Stock-P1.7-evidence.zip`，构建保留 14 天。校验会检查静态页面中的附件与锚点、压缩完整性和逐文件摘要。外部引用由读者主动点开，构建不登录或请求文内站点。

比较历史摘录时，打开 [p17/precision.html](evidence/p17/precision.html)。先试[样例 14](evidence/p17/examples/14-fictional-display-a.csv)和[样例 15](evidence/p17/examples/15-fictional-display-b.csv)。单位只写了「万」时，分别试算万股和万手，保留疑问。

核对两路行情时，先开 [p16/coverage.html](evidence/p16/coverage.html) 看同一证券和时点有没有合格读数，再看 [p17/gaps.html](evidence/p17/gaps.html) 里最长一段缺口。在 [p17/trades.html](evidence/p17/trades.html) 切换上午和下午，区分同一秒和同一笔成交。导出只含时段计数。三个样例均为虚构练习，未连接行情源。

用 [Stock-P1.7-model-decisions.html](evidence/p17/decisions.html) 或复核包里的 `p17/decisions.html` 打开[假设和结果](evidence/p17/abstention.md)对应的逐组记录。计数提示中有些配置一直停选，仍须核对有唯一答案的情况。

在 [p17/pairs.html](evidence/p17/pairs.html) 切换题库和时限，看双方都按时交卷的题数。选零毫秒时，配对正确率显示「证据不足」。[逐行作答](evidence/p17/flags.md)与[配对对照](evidence/p17/pairs.md)使用固定虚构题，页面不调用模型。

下载 [Stock-P1.7-quarters.html](evidence/p17/quarters.html)，或打开复核包里的 `p17/quarters.html`。用[练习 13](evidence/p17/examples/13-fictional-quarters.csv)核对两组累计和单季数字，再从公告摘录助手选取自己有权在本地查看的同一证券、同一年度合并累计 CSV。注意[公告日期、单位与同日冲突](evidence/p17/quarters.md)。这份页面单独附送，不在 Ubuntu 安装包内。

用 [Stock-P1.7-weekly.html](evidence/p17/weekly.html) 可以[按开市日对照日线和周线](evidence/p17/weekly.md)。它单独提供，亦收在复核包的 `p17/weekly.html`。样例 11 是日线，12 是周线。周线文件只用于这个工具，避免误导入桌面日线库。

离线资料包与安装包分别交付。先完整解压 `Stock-P1.7-evidence.zip`，在同名子目录打开 `index.html`。主页面按界面、历史文件、本机模型和性能分组。点击「↗」才需联网查看原始出处或仓库。嵌入的图和练习都保留本地路径，移动时请保留整个目录。附带的 CSV 属于虚构练习或核对结果。该包不含可安装程序、用户资料或模型权重。

把两份本机模型回执放在一起看时，先读[共同误选](evidence/p17/agreement.md)。在 [p17/agreement.csv](evidence/p17/agreement.csv) 按套题和方法筛选，再核对同一题八次选择是否相同。

在 [p17/paired.html](evidence/p17/paired.html) 切换两组八小时实测的指标。选择「仍可观察的输入框」，滑块会按五轮移动。切换末段范围，观察最后六轮是否影响结论。该页另从[逐阶段记录](evidence/p17/paired.csv)复算。

性能部分可以[逐项对照 P0 和 P1.7](evidence/p17/ubuntu.md)，也能对照[五轮八小时](evidence/p17/endurance.md)。只看图表时无需原始数据。若要从原记录验证图表，另用交付的 `Stock-P1.7-replay.zip`，只解压最外层。按[离线复算说明](evidence/p17/replay.md)核对四个包。文档构建不包含这份测量包。

要自行组装离线阅读包，在装有 Python 3.12、Node 24 和 Pandoc 3 的开发环境中从代码仓库根目录执行。浏览时无需这些开发工具。

```bash
.venv/bin/python -m infrastructure.packaging.verification Stock-P1.7-evidence.zip
unzip Stock-P1.7-evidence.zip
(cd Stock-P1.7-evidence && sha256sum --check --strict SHA256SUMS)
```

[组装程序](../infrastructure/packaging/verification.py)逐项读取固定清单，不遍历用户目录。报告经 Pandoc 转为 HTML，本包已有的链接优先打开本地材料。未收录的源文件链接到指定版本。输出文件已存在时停止，不覆盖旧包。核对压缩包本身请用交付时附带的独立 SHA-256 文件。
