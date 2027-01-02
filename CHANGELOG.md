# 观潮 · 更新日志

产品版本与设计迭代分别记载。正式发布后在此保留对应版本的变更及发布链接。

## 2027-01-02 · [P1.9.11 对照多只股票的同一段日线](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.11)

- 同页多股区间、日线定位与分时两点核对。安装后验证同一委托的逐笔自记、云端跨年交接和邮件重试，见[实装与公开下载](docs/releases/v1.0.0-alpha.1.p1.9.11-checks.md)。
- [三次 CI 合并实测](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/evidence/p19/ci-ubuntu.md)分别记录首轮诊断、两套系统并行安装，以及日线定位与投研回执两类推送选择 X11 用例的结果。增加打包前的原生文件架构检查。

### 独立的 P2 离线演练

- [回执与逐笔时效](https://github.com/agtaguero/Stock/blob/589659eafb6a9552c22e369b89bca7033c596aef/docs/evidence/p2/receipt-window.md)可自行换接收顺序、查看未获证或已经迟到的原因。此页单独提供。

## 2027-01-02 · [P1.9.10 大字缩窗切页与安装包核对](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.10)

- 缩小窗口后按当前宽度切页。在两套 Ubuntu 上复查两档字号和四个临界宽度，核对发布桌面资源、P1.9.9 升级与回退。见[安装与下载复核](docs/releases/v1.0.0-alpha.1.p1.9.10-checks.md)。
- 合入 [P0 构建预检](https://github.com/agtaguero/Stock/pull/1)。[实测](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.10/docs/ci-preflight.md)区分本地、集成推送和功能分支的用时。

## 2027-01-02 · 分支维护

- [启动复查](.github/workflows/measure-startup.yml)的两个历史选项改为读取固定提交，[启动实验](https://github.com/agtaguero/Stock/commit/c779c76d6ac92b99cc44c7e3f5cec3a5a03feb31)和[首个补丁](https://github.com/agtaguero/Stock/commit/1e093f2098e73bb96146f068ab2f70f694267177)保留原选项名与三个对照版本。P1 集成选项仍读最新代码。
- 加入[合并后清理步骤](docs/development-agents-1.0.0.md#分支与合并)，保留开放 PR、在研任务和长期维护分支。已发布的标签及附件保持不变。

## 2027-01-01 · [P1.9.9 两日行情、B 队个人复盘与云端用量](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.9)

- 按两天沪深收盘表对照方向和因子。历史分时可固定起点。见[安装、查询与下载复核](docs/releases/v1.0.0-alpha.1.p1.9.9-checks.md)。
- 按渠道配对手机邮件回执。B 队在模拟月报中核对本人决定、模拟成交与逐日差额，云端用量按字段细分。[试用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.9/docs/evidence/p19/patch9.md)列出操作路径和边界。

## 2027-01-01 · [P1.9.8 首页行情、沪深收盘表与 B 队提醒延迟](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.8)

- 首页支持单股快照、名称查找和按日收盘。量额差异逐日核对。见[安装、查询与下载复核](docs/releases/v1.0.0-alpha.1.p1.9.8-checks.md)。
- 四档提醒实验增加两种延迟与收件顺序。B 队试算保留不利样本，云端演练测试 HTTP 中断。[试用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.8/docs/evidence/p19/patch8.md)列出操作路径和边界。

## 2027-01-01 · [P1.9.7 个股快照、盘后分时与昨收核对](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.7)

- 可独立查询带日期和状态标记的单股快照。查到日线后能对照采样分钟、昨收和因子。保留不同来源的差异。见[安装、查询与下载复核](docs/releases/v1.0.0-alpha.1.p1.9.7-checks.md)。
- 新增同一笔模拟委托的手机和邮件提醒、A 队更正、C 队独立反证及两岗首批用量试运行。[试用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.7/docs/evidence/p19/patch7.md)列出操作路径和边界。

## 2027-01-01 · [P1.9.6 首页查价、日线核对与提醒手记](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.6)

- 首次打开个人库可按回车查价，收藏后对照两次刷新。前复权可核对两家同一组日期的开高低收。本机日线读表只定位一次列名，按顺序归并。见[安装、查询与下载复核](docs/releases/v1.0.0-alpha.1.p1.9.6-checks.md)。
- 分开记录两路提醒的送达、获证、看到与记下时间。B 队加入同分选样、反证迟到与团队额度复核。[试用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.6/docs/evidence/p19/patch6.md)列出新增离线页面及样例。

## 2027-01-01 · [P1.9.5 自选行情、量额核对与分路提醒](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.5)

- 在「我的行情」手查本页收藏，分别查看行情日、三周开市安排和日线，按键移动光标时复用图形。多股可逐日对照。两家日线分别列量、额和差值。见[安装、查询与下载复核](docs/releases/v1.0.0-alpha.1.p1.9.5-checks.md)。
- 延迟对照逐路核验送达，跨日记录保留撤单时的模拟成交。D 队核对三种合成回执，运行限制只处理内置试算。[试用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.5/docs/evidence/p19/patch5.md)列出 13 个便携页面、21 份编号样例和 6 份模板。

## 2027-01-01 · [P1.9.4 收盘概览、跨年复核与多轮核账](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.4)

- 收盘概览保留两份汇总的日期，可与已查历史指数核对。同一安装包在两套 Ubuntu 上分别验证 127 项桌面用例、手动查询及从 P1.9.3 升级回退。[安装、查询与下载实测](docs/releases/v1.0.0-alpha.1.p1.9.4-checks.md)。
- 本机后台提前准备。B 队可复核跨年四表和同秒申请。云端重启对账、关窗重连、手机与邮件延迟使用合成材料。[试用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.4/docs/evidence/p19/patch4.md)列出完整包的 11 页本机工具、20 份样例和 6 份模板。

## 2027-01-01 · [P1.9.3 千日行情、五分钟线与季度复盘](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.3)

- Ctrl+Shift+K 打开真实行情。新增千日历史、日周月 K、本机五分钟 CSV 和文件昨收核对。修复回看时新帧刚显示便按键可能漏跳的问题。
- [试用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.3/docs/evidence/p19/patch3.md)演示 B 队按送达凭证和后续等待复核一个季度的仓位。云端流式响应、中断、通知日报和周报均用模拟材料。完整包有八个离线页面。
- [双系统升级回退与手动行情核验](docs/releases/v1.0.0-alpha.1.p1.9.3-checks.md)各通过 120 项桌面测试。请先备份，确认下载的是未签名 amd64 预览包。

## 2027-01-01 · [P1.9.2 多股查询、指数对照与独立复核](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.2)

- 本机按简称找代码，预览后可一次查 2 至 5 只股票。个股与指数按共同交易日比较，区分元和点。
- [试用指南](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.2/docs/evidence/p19/patch2.md)新增四队独立提交与截止披露、云端岗位预检和 B 队自研工具复算。完整 ZIP 增加两份离线网页和一份盘口样例。
- [双系统安装与行情核验](docs/releases/v1.0.0-alpha.1.p1.9.2-checks.md)各通过 108 项桌面测试，另验 P1.9.1 升级与原备份回退。未签名 amd64 预览包，请先备份。

## 2027-01-01 · [P1.9.1 沪深行情互核与投研演练](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.1)

- 查看行情日和开市日，按需查市场分布、前复权或两家服务的历史日线，也可在本机比较两只股票和两份个人文件。
- [试用入口](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.1/docs/evidence/p19/patch.md)增加 B 队新样本、月报、云端协议及两种提醒的离线验证。完整 ZIP 附三份可单独打开的演练页面。
- [双系统实测](docs/releases/v1.0.0-alpha.1.p1.9.1-checks.md)各通过 96 项桌面测试，另验 P1.9 升级与原备份回退。未签名 amd64 预览包，升级前请先备份。

## 2026-12-31 · [P1.9 行情依据与 B 队演练](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9)

- 手动单股查询增加交易日、上条收盘和本机时刻。支持自有行情 CSV 的本机核对，整表差异复用索引。
- [投研演练](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9/docs/evidence/p19/desktop.md)新增 B 队失败样本、团队隔离与云端固定回执。测试订阅按手机与邮件分别控制，可核对部分成交、撤销和等待后的候选报价。
- 首次启动升级到第 5 版资料库，恢复副本后停发。已有资料务必先备份。双系统共用未签名 amd64 构建。[发行文件与测试](docs/releases/v1.0.0-alpha.1.p1.9-checks.md)

## 2026-12-31 · [P1.8 沪深行情预览](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.8)

- 首页、工具栏和 Ctrl K 新增[真实行情查询](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.8/docs/evidence/p18/README.md)。免费查询单只沪深 A 股，支持日 K、明细、本机收藏和缓存提示。
- 只在查询或刷新时发送当前代码，限个人非商业研究。报价不接入研究模型或模拟交易。没有秒级推送或五档。
- 区分取数失败和网络故障，保留原有输入供手动重试。[本机复测](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.8/docs/evidence/p18/performance.md)记录日 K 与明细的切换开销，以及同时运行本地模型的结果。
- [同一份 Ubuntu amd64 包](https://github.com/agtaguero/Stock/actions/runs/52927131583)分别在 24.04 和 22.04 下检查安装、查询和原有离线功能。已保留旧标签与安装文件。

## 2026-12-31 · [P1.7.1 Ubuntu 兼容预览](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.7.1)

- Ubuntu 22.04 和 24.04 LTS amd64 共用一份桌面包。修正旧版系统库依赖，验证离线日线复算、重启恢复和中文输入。
- 新增[双系统发布检查](docs/ubuntu-releases.md)。复用已通过两个运行器实测的原始构建包，在公开前逐个校验附件，保留历史版本。

## 1.0.0 · 未发布

### 2026-12-29

- 交付 [1.0.0-alpha.1 离线测试包](docs/running.md)。Ubuntu 24.04 amd64，支持本机和独立后台。提供[离线试用手册](docs/evidence/p0/guide.pdf)、[17 张实测截图和 19 项场景结论](docs/evidence/p0/README.md)、[性能记录](docs/evidence/p0/performance.md)及[按用途核对的来源清单](docs/evidence/p0/sources.md)。未签名，未发布正式版。
- 支持 5,000 只合成证券每秒刷新、300 只临时自选、批量历史和独立复算。财报按校验可用时间显示更正，提供[重复投递和后续更正的 P1 样例](docs/evidence/p0/handoff.md)。
- 增加 Ubuntu [原生 Wayland、多窗、输入法和系统辅助功能核对](tests/platform/README.md)。验证同版本重装、从备份恢复，以及两个独立环境之间的身份检查、重连和关闭桌面后的服务可用性。
- 修复原生 Wayland 窗口已加载却不可见、窄窗大字号标签重叠、重连中断后自动暂停与旧服务健康响应迟到。复用已确认的切股画面，行情增量只更新末端两根，避免逐秒重复取整段历史。后台按日累计均价，只复用已结束的周月数据。增加[一日全市场分钟文件写入和逐行复读测试](tests/performance/README.md)。
- 用 [Orca 46.1](tests/platform/README.md#orca-朗读文字) 逐行核对自选、时点、分钟状态及成交量，确认回看 10:32:59 时未提前读出 10:33:00 的成交量。
- 新增暂停及播放期间健康状态查询失败的恢复测试。三种副窗在[虚拟双屏](docs/evidence/p0/README.md#multiscreen)上未串股或串时。Sway 停用 2 倍输出后原窗口可能保留高比例绘制，重开副窗可恢复。
- 完成[单次连续 8 小时运行](docs/evidence/p0/performance.md#soak)和[低并发复测](docs/evidence/p0/performance.md)。479 轮、24 次后台重启、96 次副窗开关，全部正常收尾。记录慢启动、三窗切股、行情展示、重连和换尺停顿，并保留先前中断的对照数据。新增后台启动分段及动画对照测试。
- 真实行情未获准接入，实际观察 0/5 个交易日。实体触控板、混合缩放多屏、实际读屏语音和硬件加速待验。没有调用模型或发出真实委托。

#### 首次开发与计划

- 加入 Ubuntu amd64 桌面、独立 Linux 服务和 [GitHub Actions 应用构建](.github/workflows/application.yml)。[安装及开发说明](docs/running.md)。
- 实现空自选与演示库、分组搜索、行情回放、月亮时间轴、W 解释、比较、资料、测试提醒和联动副窗。四个工作区共用观察时刻，后续阶段的任务及账户只展示固定事件。
- 增加 SQLite WAL 与不可变历史批次、质量回放、量化独立复算、5,000 条合成报价与 5,000 根历史的负载检查。无真实行情或模型调用。
- 修复一分钟收齐前后的时点核对、四股比较返回、提醒重复与断线后回执、Ubuntu 精简环境缺失时区数据等问题。
- 确认 [Ubuntu 为首测桌面平台](docs/ROADMAP.md#platforms)，x86 按 64 位 amd64 准备，后续适配 Windows 和 macOS。完成[开发工具与 Ubuntu 容器预检](docs/p0-1.0.0.md#start)，建立四个独立工作树。
- 确认 [P0 实施方案](docs/p0-1.0.0.md)，把 4 个工作包细化为 5 步、20 个子项。为首周四股走查、独立交接和第三周 Alpha.1 目标设置检查条件。
- 明确[技术选型与目录归属](docs/p0-architecture-1.0.0.md)。桌面采用 Electron、React、TypeScript 和自研 Canvas 图表，Python 后台支持本机及独立 Linux。P0 采用 SQLite WAL、Parquet、DuckDB 和 Polars，P1 再评估服务器 PostgreSQL。
- 增加 [P0 验收手册](docs/p0-acceptance-1.0.0.md)，沿用原 19 项场景，补充 10 项性能目标、实际测量办法和发布判定。实时行情单独核权比测。

### 2026-12-28

- 确认 [P0～P5 开发计划](docs/development-1.0.0.md)，明确四次体验交付、两次内部演示和正式版范围。看盘优先，量化基础并行，P2 提前统一回测与模拟交易规则。
- 将主智能体、Desktop、Data、Research 的职责拆入[六期共 24 个工作包](docs/development-agents-1.0.0.md)，为[96 项现有验收场景](docs/acceptance-map-1.0.0.md)分配主责、复核和跨期复验。当前仅完成规划。
- 确认 [桌面前端 4.1.1 ＋ 三条定稿修订](docs/frontend-1.0.0.md)。统一看盘、团队、实验、账户及后台入口。明确样本身份与计数、任务时间与操作回执、焦点与实际点击区域。
- [归档设计稿和评审](docs/design/1.0.0/README.md)，补齐视觉规范、四条操作路径和 [32 个待验收场景](docs/design/1.0.0/acceptance.md)。保留原型原件，未改动应用代码。
- 增加[九页定稿导读](docs/design/1.0.0/guide.pdf)，从六个关键画面查到月报分支和三条修订。
- 增加 GitHub Actions 文档完整性检查与 ZIP 打包，不执行原型脚本。
- 在 Stock 独立建档，汇集先前确认的产品、行情与 AI 研究方案。保留旧版资料的固定版本链接。订阅月费按变量记录。
- 补充 GPT 岗位分工、非 GPT 独立对照、模型授权与成本核算方案。

### 2026-12-27

- 确认长期自主研究、团队竞争、独立模拟账户、总监调配和阶段验收方向。
- 确认 Electron 桌面与可独立运行的 Linux 后台分工，整理行情降级、历史时点、数据预算和比测方案。
