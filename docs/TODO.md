# 观潮 Stock · 开发与验收 TODO

- [x] [P1.9.11 安装与下载](releases/v1.0.0-alpha.1.p1.9.11-checks.md)复核 22.04 和 24.04 的升级和回退、首页价格与分时区间、四项附件及 126 个桌面资源。
- [x] [独立复算](https://github.com/agtaguero/Stock/blob/589659eafb6a9552c22e369b89bca7033c596aef/docs/evidence/p2/receipt-window.md)回执、等待时间和单笔模拟条件。与公开安装包分别交付。

- [x] [P1.9.10 双系统安装](releases/v1.0.0-alpha.1.p1.9.10-checks.md)核对 P1.9.9 升级、回退、手动行情、大字缩窗、四项下载和 123 份桌面资源。

- [x] [P1.9.9 同包安装记录](releases/v1.0.0-alpha.1.p1.9.9-checks.md)包含两日收盘对照、因子、分时起点和升级回退、四项发行下载与 75 项内层清单。

- [x] [P1.9.8 同包安装记录](releases/v1.0.0-alpha.1.p1.9.8-checks.md)包含单股查询、快照、按日沪深收盘表、量额差异和升级回退、四项发行下载与 72 项内层清单。

- [x] [P1.9.7 同包安装记录](releases/v1.0.0-alpha.1.p1.9.7-checks.md)包含沪深单股、采样分时和昨收核对、升级回退、四项发行下载与 72 项内层清单。

- [x] [P1.9.6 同包安装记录](releases/v1.0.0-alpha.1.p1.9.6-checks.md)包含真实日线、前复权对照、升级回退、四项发行下载与 70 项内层清单。

- [x] [P1.9.5 两套 Ubuntu 复核](releases/v1.0.0-alpha.1.p1.9.5-checks.md)使用同一构建，核对真实历史量额、安装、升级与原备份回退。
- [ ] 另验独立授权盘中源的五个交易日、实机收件和云端真实用量。当前只查个人延迟行情和演练回执。见[集成清单](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/TODO.md)。

<a id="delivery"></a>

## 2027-01-01 · P1.9.1

- [x] 发布[两套 Ubuntu 共用的桌面预览包](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.1)。[复核](releases/v1.0.0-alpha.1.p1.9.1-checks.md)安装、升级、回退、延迟行情和四项匿名下载。
- [x] 分离三份可在手机或电脑离线试用的演练页面，保持云端账号与通知服务关闭。
- [ ] 在[开发清单](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/TODO.md#pilot)跟踪 P0 长测、P2 的四队研究与延迟实验。成交时点、实机外设与真实渠道仅在取得相应条件后另验。

## 2026-12-31 · P1.9

- [x] 发布[双系统同包的 P1.9](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9)。手动复验沪深样例。核对[试用包和独立后台](releases/v1.0.0-alpha.1.p1.9-checks.md)，升级提醒先于安装命令显示。
- [x] 在本机用虚构材料验证云端协议、B 队成本与基准、测试订阅和延迟对照。
- [ ] 按[开发清单](https://github.com/agtaguero/Stock/blob/feature/p1-integration/docs/TODO.md#pilot)分别复验行情授权、跨日服务和长期表现。生产模型、实际通知和盘中双路观察尚未通过。

## 2026-12-31 · P1.8

- [x] 发布[支持个人查询真实行情的 Ubuntu 安装包](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.8)。继续验证两个系统使用同一份文件。
- [ ] 继续核验真实成交时刻、独立来源与五档可见范围，见 [P1.8 清单](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.8/docs/TODO.md#delivery)。

## 2026-12-29 · 1.0.0 开发进度

- [x] 确认[六个阶段与四次体验交付](development-1.0.0.md#releases)、[主智能体和三个子智能体的分工](development-agents-1.0.0.md)及正式版范围。
- [x] 将[96 项既有场景](acceptance-map-1.0.0.md)安排到各期，区分独立复核、局部验证、完整验收和真实观察。
- [x] 确认 [P0 实施方案](p0-1.0.0.md)、[技术路线与拟建目录](p0-architecture-1.0.0.md)和[验收方法](p0-acceptance-1.0.0.md)。P0 离线开发已启动。
- [x] 确认[桌面平台计划](ROADMAP.md#platforms)。首测 Ubuntu，按 x86_64（amd64）准备，后续适配 Windows 和 macOS。
- [x] 完成[开工前核对](p0-1.0.0.md#start)。核实开发工具和 Ubuntu amd64 容器基础环境，建立四个工作树，选定离线样本与测量口径。
- [x] 锁定依赖并准备[可运行的离线样本](running.md)。提交 895554a、217037e、95a78d7、af07edc，四个方向已合流。
- [x] 记录[安装包与图形会话](evidence/p0/README.md#platform)、[首轮进度重估](p0-1.0.0.md#progress)和 [P1 事件样例](evidence/p0/handoff.md)。
- [x] `0c6c137` 在 Ubuntu 安装环境完成[连续运行](evidence/p0/performance.md#soak)，`8abd039` 与 `c21e0b2` 补充冷启动、[后台和换尺对照](../tests/performance/README.md)。保留高并发、独立复测与早期失败记录。
- [ ] 真机测试时记录 Ubuntu 实际版本、处理器和 GPU、显示器、原生会话、输入、读屏和混合缩放。复测后重估剩余工期。

以下记录各工作包的交接情况，功能细节保留在[业务清单](#stock-100)与[桌面清单](#frontend)。交付物、独立复核、未验证范围和提交均有记录后再勾选对应工作包。体验版状态另按[发布条件](development-1.0.0.md#release)核实。

### P0 · [看盘与基础](development-agents-1.0.0.md#p0) · [验收](acceptance-map-1.0.0.md#p0)

- [x] P0-Core　895554a、87ad81b、45bece8、7a6161b、fe43fab 完成工程隔离、共同接口、快照与重连、构建、安装和恢复。见[交接记录](evidence/p0/README.md)。
- [ ] P0-Desktop　af07edc、4c0a46e、e83a25c、cc23082、d8c6a47 已交 Ubuntu 安装版、图表、看盘和回看。8a7443c 已验证[独立图形会话与原生输入](../tests/platform/README.md)。已核对[Orca 朗读文字](../tests/platform/README.md#orca-朗读文字)和[混合缩放副窗](evidence/p0/README.md#multiscreen)，跟踪 Sway 停用输出后的残留比例。尚缺真实显示器、触控板、多屏和读屏语音。
- [ ] P0-Data　9c523dc、bd12e09、8058450、6ee4d0c、e252917、0c6c137 已交日线与分钟历史、时点、故障回放和中断恢复。1ae7837 提供[离线覆盖率核算](evidence/p0/sources.md)，获准产品和真实比测 0/5 个交易日。
- [x] P0-Research　冻结输入、最小因子复算与并发压力样例。95a78d7、0f9f5db、54fe70c、75f980b 完成量化、混合测量、独立复核和容量抽样。真实长期负载另见步骤四。

<a id="p0-steps"></a>

#### 五步交接记录

以下五项横向核对同一步的四个子项，与上面的四个工作包共用证据。每步记录提交、复核、未测范围与修复计划。

- [x] [第 1～2 日](p0-1.0.0.md#step1)　空库、独立安装、公共样例、快照和增量。Ubuntu 无开发运行库环境已核对独立服务启动。
- [x] [第 3～5 日](p0-1.0.0.md#step2)　完成[四股走查](p0-1.0.0.md#demo)，保留切股、回看时点、输入焦点和[修复记录](evidence/p0/README.md#本轮修复)。
- [x] [第 6～9 日](p0-1.0.0.md#step3)　关闭 AI 的看盘、资料与提醒可用，已核实冻结输入、财务版本、历史复算和并发发布。
- [ ] [第 10～12 日](p0-1.0.0.md#step4)　独立服务、断线、并发、覆盖安装和资料恢复已复验。[性能数据](evidence/p0/performance.md)已覆盖十项目标。待对齐真机启动、渲染与服务时钟，复核慢启动、行情展示、重连、三窗和换尺停顿。
- [ ] [第 13～15 日](p0-1.0.0.md#step5)　[19 项验收](evidence/p0/README.md#cases)中 11 项完整通过，8 项局部通过。已交付离线测试包。待复验硬件与性能偏差后再行[发布审查](p0-acceptance-1.0.0.md#release)。

真实来源进度按下方[业务清单](#stock-100)独立记载。未完成比测的用途保持关闭，不能用离线结果抵扣观察日。

#### 后续桌面适配

- [ ] Windows　构建独立安装包，复跑[桌面验收](p0-acceptance-1.0.0.md#platforms)，记录已测系统与架构。
- [ ] macOS　构建独立安装包，复跑[桌面验收](p0-acceptance-1.0.0.md#platforms)，记录已测系统与架构。

### P1 · [后台与授权](development-agents-1.0.0.md#p1) · [验收](acceptance-map-1.0.0.md#p1)

- [ ] P1-Core　任务持久化、授权、预算和操作回执。
- [ ] P1-Desktop　离线演练、启动、后台队列、账单和停止入口。
- [ ] P1-Data　事件去重依据、公告修订和字段许可。
- [ ] P1-Research　单队研究、模型接入、证据核验与合规试用。

### P2 · [投研与量化](development-agents-1.0.0.md#p2) · [验收](acceptance-map-1.0.0.md#p2)

- [ ] P2-Core　团队隔离、沙箱、最终留出登记及共用交易规则。
- [ ] P2-Desktop　课题、经理、实验、样本和研究工具页面。
- [ ] P2-Data　历史快照、重叠样本、基准和因子输入。
- [ ] P2-Research　独立提交、策略验证、研究工具与失败复现。

### P3 · [模拟账户](development-agents-1.0.0.md#p3) · [验收](acceptance-map-1.0.0.md#p3)

- [ ] P3-Core　固定配置、组合合成、独立风控、撮合与账本。
- [ ] P3-Desktop　目标、委托、持仓、撤单和暂停的逐笔追溯。
- [ ] P3-Data　执行证据、权益、结算与独立复算。
- [ ] P3-Research　完整目标、版本有效性和前瞻登记。

### P4 · [考核与调权](development-agents-1.0.0.md#p4) · [验收](acceptance-map-1.0.0.md#p4)

- [ ] P4-Core　独立评分、配置资格、调权约束及降权恢复。
- [ ] P4-Desktop　总监、规则、回执、复核和两种结局。
- [ ] P4-Data　长期对照及单次调权贡献复算。
- [ ] P4-Research　调与不调的依据、成本、风险和后续复查。

### P5 · [长期运行](development-agents-1.0.0.md#p5) · [验收](acceptance-map-1.0.0.md#p5)

- [ ] P5-Core　故障演练、集成验证、候选版和正式交付检查。
- [ ] P5-Desktop　月报、待办、续期、正式对照和桌面全量回归。
- [ ] P5-Data　跨日核账、长期缺口、备份与恢复验证。
- [ ] P5-Research　经理任期、团队演进、长期记忆和下月计划。

<a id="stock-100"></a>

## 2026-12-27 · Stock 1.0.0 长期自主投研

- [x] 记录[产品决定、建议边界与待定项](plan-1.0.0.md)、[团队自治](teams-1.0.0.md)、[总监考核](allocation-1.0.0.md)和[验收设计](checks-1.0.0.md)。
- [x] 记录 Electron 与独立后台的分工、[纯 Linux 行情方案](market-data-1.0.0.md)、[历史覆盖与年度预算](data-budget-1.0.0.md)及比测方法。
- [x] 记录[GPT 分工与接入边界](models-1.0.0.md)、[套餐覆盖与费用试算](model-budget-1.0.0.md)、跨模型比较及专项验收设计。
- [ ] [P0](checks-1.0.0.md#base) 分离安装和数据目录、更新和发布通道，验证离线看盘、资料时点与日常响应。
  - [ ] 核对[授权与报价](data-budget-1.0.0.md#rights)，用同一样本验证分钟回填、财务更正、公告原文、退市及历史规则。分别列首年和续年费用。
  - [ ] 建立统一采集、分层订阅、校时与降级。按阶段完成[行情专项 M01 至 M12](checks-1.0.0.md#market)，记录每项尚未满足的依赖。
  - [ ] 获准后按用途进行[至少五个真实交易日比测](checks-1.0.0.md#live)，先选看盘和初筛来源。列明主备、未通过项、缺口和增购理由。
- [ ] [P1](checks-1.0.0.md#research) 实现长期任务、事件去重、权限与预算、字段级证据、暂停和重启恢复。
  - [ ] 用[固定回执](checks-1.0.0.md#models)验证模型目录、权限交集、逐轮预留、待核占用、限流与断开。确保没有授权就不会发生付费请求。
  - [ ] 分别核实本机、自托管 Linux 和无人值守的使用条件。获准后[分批试运行](checks-1.0.0.md#model-live)，核实个人预留、共享额度、点数和账单。
- [ ] [P2](checks-1.0.0.md#teams) 实现团队隔离、研究程序沙箱、独立复核、版本对照与留出期保护。
  - [ ] 验证 C 队可独立运作、反方先封存、工具隔离和[同题模型比较](models-1.0.0.md#comparison)，区分配对质量与全量可用性。
- [ ] [P3](checks-1.0.0.md#execution) 建立独立模拟账本、主账户目标合成、风险检查与逐笔核算。
  - [ ] 先验收收盘决策与下一交易日开盘模型。盘中模拟须单独验证[指令时序、行情时效和成交依据](market-data-1.0.0.md#execution)。
- [ ] [P4](checks-1.0.0.md#allocation) 完成独立绩效评价、动态配置、总监对照和降权恢复。
- [ ] [P5](checks-1.0.0.md#evolution) 验证经理培养、长期记忆、团队孵化升降级、跨日运行及月报。
  - [ ] 复核经理与总监模型换任、回退、未到期判断归属，按月对账并评估资源调配效果。
- [ ] 分开记录离线回放、桌面实测、真实时间前瞻观察、限制和仍未确认的参数。

<a id="frontend"></a>

## 2026-12-28 · Stock 1.0.0 桌面前端

- [x] 确认[设计总纲](frontend-1.0.0.md)、[视觉与窗口规则](design/1.0.0/visual.md)、[四条操作路径](design/1.0.0/flows.md)及[三条修订](design/1.0.0/revisions.md)。
- [x] 分开归档[当前依据和设计沿革](design/1.0.0/README.md)，记录原型已知偏差、页面索引和验收方法。
- [ ] P0 完成无 AI 看盘、切股、回看时点、行情断线和[原生窗口输入](design/1.0.0/acceptance.md#input)。每期复验涉及的键盘焦点和热区。
- [ ] P1 接入后台、七项授权、队列、超额控制与回执。验证关窗、单队暂停、停计划及撤权的实际范围。
- [ ] P2 完成[线索、研究与样本](design/1.0.0/acceptance.md#experiments)及自研工具权限验证，覆盖 R1 的组内定位和 R3 的密集点。
- [ ] P3 由持仓追到目标和委托，核对部分成交、撤单、账户和独立对照。
- [ ] P4 验证[调权、停止与断线重发](design/1.0.0/acceptance.md#receipts)。复验 R2 的时间与回执一致性。
- [ ] P5 两种结局分别验证[长期回顾和正式对照](design/1.0.0/acceptance.md#month)，补齐 R2 过期重试、R3 选项焦点和预留对账。
