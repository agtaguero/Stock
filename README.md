# 观潮 · Stock

**观潮 P1.9.11 · 对照多只股票的同一段日线**　[下载 Ubuntu 22.04 / 24.04 桌面安装包（amd64）](https://github.com/agtaguero/Stock/releases/download/v1.0.0-alpha.1.p1.9.11/guanchao-stock-p1-1.0.0-alpha.1.p1.9.11-linux-amd64.deb) · [发布说明与校验](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.11) · [试用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/evidence/p19/patch11.md) · [双系统实测](docs/releases/v1.0.0-alpha.1.p1.9.11-checks.md)

**升级前请先备份。** 已有 P1 资料时，在「后台 → 后台连接 → 创建备份」另存副本，退出旧版和后台。P1.9 至 P1.9.11 沿用第 5 版数据库，更早版本首次打开旧库会升级。回退请用旧版和原备份恢复到空目录。[备份、升级与回退](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/running.md#备份与恢复)

**多股区间对照**　在空白首页输入六位代码并按回车，或在「我的行情」点「查询本页」。展开「本页区间对照」选起止日，同步比较 1 至 5 只。按「日线间隔 → 定位」复核缺报两端。见[图例与操作](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/evidence/p19/patch11.md)。

**缩窗后切页**　在外观里选 130% 字号。缩小窗口后立即按 Ctrl+2 进入团队页，侧栏随窗口宽度收起。选中股票时可按 W 展开解释。见[复现与边界](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/evidence/p19/workspace-width.md)。

### 看沪深真实行情

1. 个人看盘首页还没收藏股票时，输入沪深 A 股六位代码，按回车或点 **首页查价**。有收藏时，点 **查询本页**。点 **刷新本页 → 与上次比较** 查看相邻两次的变化。打开软件不会自动取价。「体验演示」显示虚构行情。 要快速看一只股票，可直接点 **查询个股快照**。已有收藏请展开「单只快照」选一只。
2. 先核对 **行情日**。「行情依据」会列出本机接收时刻和开市日提示。按[接口说明](https://ashareapi.com/docs/endpoints/quote/)，免费档约 5 分钟更新，实际可能更慢。休市时仍可能看到上个交易日的记录。
3. 要查另一只，按 **Ctrl+Shift+K** 或点 **查看真实行情**。输入代码后点 **查询行情**。主日线不可用时，也可以单独按 **查询个股快照** 看行情日、价格及来源状态标记。快照按自然日缓存。还可以按名称找代码，点星形收藏。在 **多股查询** 中预览 2 至 5 只股票，再点「一次查询」。逐股检查行情日和缺项。展开「逐日对照」可定位最近全组可比日。「指数对照」可按共同历史日期比较股票与上证指数或创业板指。
4. 查单股时可以在「复权核对」比较原价和前复权，或在「日线互核」另查第二家历史日线。展开「核对成交量与成交额」仅使用已收到的两份数据，保留不同的原数值及缺项。只看市场分布可直接点「查询市场涨跌」。
5. 查 **千日行情**，分别查看原价和比例前复权历史日线，可切换日、周、月 K。在 **复权比例** 中选相邻两个开市日，点「对照另一家的前复权 → 查询这两天的前复权」核对同一天的四价。**本机五分钟线** 读取本人 CSV，每天按 48 个时段检查缺行。
6. 在 **收盘概览** 分别点查「指数与成交额」和「涨跌家数」，核对两个日期。先查过上证指数或创业板指的历史时，可用相同收盘日核对最高、最低和收盘。
7. 查到原价日线后，在 **盘后分时** 选择过去的交易日，按左右键看采样分钟。用 **昨收核对** 区分当日参考、前一次收盘和调整因子。不同来源的金额、极值可能不同，软件会逐项列出。
8. 空白首页点 **按名称找代码** 先查名录，或点 **沪深收盘表** 查过去一个开市日。可在本机按市场、收藏和代码筛选。对照已查过的日线时展开 **量额差异**，查看差多少股和多少钱。
9. 在 **沪深收盘表** 查表后点 **另查前日**，需要时再点 **查当日因子** 和 **另查前日因子**。两份累计因子用作对照，不能确认具体公司行为。
10. 在已查到的 **盘后分时** 选一分钟，点 **固定起点**。比较 1、5、15、30 分钟以后的对应格，午间与收盘后分别标明。展开「区间核对」可另选任意终点，查看两端价格、缺格和可比较的量额。

首页查询、个股及合查把预览的代码发给 A股数据 API。两天的前复权对照另发所选日期。手动查名录时向 [TickFlow](https://docs.tickflow.org/zh-Hans/sdk/python-quickstart) 发送交易所与品种，查指数或历史时每次发送一个代码。个股快照与盘后分时数据来自[赢麻了开放平台](https://open.winmale.com/)，查询会发送证券代码，盘后分时另发所选日期。昨收与因子核对向[发财树](https://money-tree.eyunzhu.com/api)及其下载站发送证券及文件参数。查沪深收盘表只向发财树及其下载站发送日期与文件参数，表内筛选不发请求。各来源可见网络地址。[查询范围与隐私](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/market-quotes-p19.md)

限[个人非商业研究](https://ashareapi.com/terms/)。交易所成交时刻、正式昨收和可交易状态待核。五日盘中比测为 0/5。市场分布缺来源时点。真实行情不会触发模型、通知或委托。

### 试 B 队与测试收件箱

完整解压后打开 **00-START.html**。不安装即可核对提醒和用量或看[两轮性能记录](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/evidence/p19/performance.md)。查真实行情请安装桌面版。

新版可分别复核[手机收到后只重试邮件](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/evidence/p2/mail-retry.md)、[本人逐笔记录](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/evidence/p2/personal-fills.md)和[团队跨月交接](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/evidence/p2/cloud-boundaries.md)。这些演练使用测试数据，不能给真实收件人发信、向模型供应商付费或自动下单。

**另行下载**　[提醒到了，哪条逐笔记录还能用](https://github.com/agtaguero/Stock/blob/589659eafb6a9552c22e369b89bca7033c596aef/docs/evidence/p2/receipt-window.md)可断网比较原队和 B 队四档等待时间。此页未列入上面的安装包和离线合集。

从个人看盘首页点 **B 队提醒延迟**。四档分别等 1、5、15、30 分钟。点一格看逐笔条件，候选报价不代表成交。

在「投研演练 → 模拟月报 → 第二路提醒」点 **看后决定**。把 12、13、23、26 号样例一起选入。若要比较等待不同时间的估值，只用 12 和 13 号，点 **20 份计划 → 拆开估值差**。

点「投研演练 → 模拟月报 → 第二路提醒 → 何时看到」。选两路合看、20 万元、1 分钟。对照 P009 的邮件送达、获证、本人看到和手写记录时间，再看 P012 的可卖数量。「通知演练」可试手机和邮件测试收件箱。完整 ZIP 含 17 个可独立打开的离线页面。

在「通知演练 → 关窗与重连 → 委托全程」选「手机获证较晚」。先送达的手机第 100 秒才取得凭证，计入等待后只能对照第 311 秒的候选报价。委托 1,400 股，已成交 700 股、撤销 700 股。手机和邮件均为离线测试。

点「送达还是获证」试试晚 5 秒与晚 65 秒的区别。用「收件顺序」核对先到的更正和迟到的旧委托。完整 ZIP 的 Stock-P2-background.html 也能在手机上离线试用。

选 **回执配对**，试试先收到证明再补齐受理记录。按观察时刻判断当时能确认哪一路，不能把受理当作实际送达。

「云端通道 → 流式回执 → HTTP 中断」用合成回执复核断线和迟到答复。打开跨年试算可检查额外费用何时让 B 队失去领先。团队与通知均用虚构资料，无需账号或密钥，未启用生产模型、付费服务、真实外发或实盘。 在「云端通道 → 用量月报 → 缓存用量」查看三家不同形式的回执，核对缓存命中、写入与输出的关系。

两套 Ubuntu 共用一份未签名的 amd64 桌面预览包，已含后台。用 `dpkg-query -W guanchao-stock-p1` 确认版本为 `1.0.0~alpha.1.p1.9.11`。若仍在运行旧版，请完全退出再打开。[受测源码](https://github.com/agtaguero/Stock/commit/7540610b4a3b0a48de38c4608cdbf12f9b8917f8) · [兼容要求](docs/ubuntu-releases.md) · [上一版 P1.9.10](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.10) · [P1.9.9](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.9) · [P1.9.8](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.8) · [P1.9.7](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.7) · [P1.9.6](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.6) · [P1.9.5](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.5) · [P1.9.4](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.4) · [P1.9.3](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.3) · [P1.9.2](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.2) · [P1.9.1](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.1) · [保留的 P1.9](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9) · [开发分支 P2 试验](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/evidence/p2/README.md)

## 早期 P0 离线预览

以下保留 P0 阶段的代码和说明。当前应用开发请从 [P1 集成分支](https://github.com/agtaguero/Stock/tree/feature/p1-integration) 开始。

面向 A 股的本地桌面研究工具。当前可离线体验看盘和历史回放。后续计划在用户授权后，让各研究团队持续提出假设、检验策略、模拟下单并复盘。每笔决策都应能追到当时可见的证据。

**P0 离线预览 · 1.0.0-alpha.1 未签名测试版**　Ubuntu 24.04 amd64 桌面与独立 Linux 后台已有可运行构建。使用虚构 A 股样本，无需模型或行情账号。团队、实验和账户展示固定事件，尚无自主投研、真实行情或交易。独立工程不读写旧版数据。

[8 页试用手册 · PDF](docs/evidence/p0/guide.pdf) · [安装与使用](docs/running.md) · [实测截图与 19 项验收](docs/evidence/p0/README.md) · [性能报告](docs/evidence/p0/performance.md) · [获取测试构建](https://github.com/agtaguero/Stock/actions/workflows/application.yml) · [开发进度](docs/TODO.md#p0-steps) · [更新日志](CHANGELOG.md)

## P0 · 首个看盘体验版

首次打开是空自选。点 **体验演示** 进入 13 只虚构股票的演示库。选「澄远动力」，按 **W** 展开解释，拖动月亮或点时间跳到 10:33:01。试着倒回两秒，比较这一分钟的成交量和当时已知的事件。

![观潮看盘，澄远动力的分时、成交量与盘口](docs/evidence/p0/market.png)

左下角的「数据」可生成日线与分钟历史、核验文件、复算收益和同分钟量比。「后台」可连接独立 HTTPS 服务。桌面和服务共用同一套接口。真实来源、物理桌面输入、多屏与后续 Windows、macOS 适配见[平台计划](docs/ROADMAP.md#platforms)和[验收手册](docs/p0-acceptance-1.0.0.md)。

**实测范围**　交付包在 Ubuntu 虚拟显示中连续运行[超过 8 小时](docs/evidence/p0/performance.md#soak)。单独复测时，普通单窗切股、搜索、拖动的 P95 分别为 115、31、27 毫秒。启动、推送、重连和多窗仍有延迟，尚未验证实体桌面流畅度。建议先用单窗体验，按 `Ctrl+,` 打开外观设置，可勾选「减少动态效果」。

## 从源码快速启动

准备 Node.js 24、pnpm 11.25.0、Python 3.12 和 uv。在桌面会话的仓库根目录运行以下命令。

```bash
uv sync --frozen --group build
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
