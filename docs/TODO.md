# 观潮 Stock · 开发与验收 TODO

<a id="delivery"></a>

## 2026-12-30 · 1.0.0 开发进度

### P1.5 · [逐秒播放、整表核对和行号复核](evidence/p15/README.md)

- [x] 28d181b、343ab4e 调整播放计时和文件解析，b387e75 记录中途最大偏差。
- [x] b511512、cc94091 双向核对两份文件，按代码和原因浏览完整明细。每次核对锁定当次文件内容。
- [x] 8e0f77e 读取本机利润表，按公告日期和报表范围筛选。复核[两期每股收益与合并利润表](evidence/p15/income.md)。
- [x] 8218d3d 冻结第二套 24 组行号题，验证 48 个正确答案与 144 个错误候选。
- [x] e363a95 完成[安装版、三条旧库回退和虚拟显示验证](evidence/p15/README.md)。[核对公开样本与除息披露](evidence/p15/installed-data.md)。外屏移除后比例自动恢复仍待处理。
- [x] [四种本机组合](evidence/p15/models.md)完成 576 组评测，保留错额、错行和失败的提示改动。
- [x] 0eb8892、1ef90ff 改进短时延误后的恢复，加入[真实子进程暂停与自然结束](../tests/platform/README.md#播放中短暂停顿)对照。
- [x] 48bac8f 把受限环境的短时播放和完整资源长测分开。短测记录权限错误，不返回残缺的资源总数。
- [x] 用两份公开历史表核对 8 日共 40 项显示值，安装版对明确拆股调整和缺少口径的文件均拒绝整表核对。记录[统计和输入限制](evidence/p15/installed-data.md)。
- [x] d459aa2、cf4f931 以修订安装版复核四种本机模型组合与八项交互修改。加入[试用手册](evidence/p15/guide.pdf)、[六个样例](evidence/p15/examples/README.md)和[离线播放对比](evidence/p15/timing.html)，随构建一起校验。
- [x] 在修订版里复核[三期更正与舍入](evidence/p15/installed-data.md#三个报告期的更正与舍入)。[本机文件、模型同负载和停顿实测](evidence/p15/performance.md)分开列出中途峰值与最终偏差。
- [x] 完成[Ubuntu P0 与 P1.5 的 16 轮对照及 100 对重开](evidence/p15/ubuntu.md)，另记录 4 组主线程追踪和三窗边界样本。
- [x] 05f921e 之后执行 384 次[原文行号对照](evidence/p15/models.md#同一科目改用财报全称之后)。[逐组查看](evidence/p15/model-checks.html)表述变化对定位结果的影响。
- [x] 复核[两次八小时运行](evidence/p15/endurance.md)与[逐秒显示](evidence/p15/timing-full.html)。两版各有 28,200 笔连续订阅和 10,072 笔桌面显示。保留[停顿前后](evidence/p15/stalls.md)的单笔间隔。

### P1.4 · [本机接入和界面复核](evidence/p14/README.md)

- [x] ca51d26、9d6dca3、70d5ef7、5035b72 完成回看步进、搜索焦点、区间与节点、成本试算、样本隔离、模拟账户、K 线和宽幅比较。查看[图表的指标和验收](evidence/p14/charts.md)。
- [x] f9b38f1、023b54c、a638eca、f9bc03d、44c5486 完成[本机日线](evidence/p14/data.md)的预览、修订、逐日对照和截止日期查询。官方文档样例不计交易日。
- [x] 76807fc、d8ba4d0 验证[两种本机模型协议](evidence/p14/models.md)和错误拒绝，保留错额与错行。日线文件、模型核验和演示研究三者隔离。
- [x] P1.4 [Ubuntu 连续八小时](evidence/p14/ubuntu.md#endurance)。完成 480 轮、24 次后台重启和 96 次副窗开关，核对计数后正常退出。
- [x] 609e964、9c2b7df、d39a970 实施重连、事件增量和逐秒重建优化。[逐秒对照、三窗与并发测量](evidence/p14/performance.md)。
- [x] d3bf78d、e04fbfb 测试两套旧库升级与原备份回退，并提供副窗比例异常的手动恢复。
- [ ] 复核实体桌面刷新、外屏插拔后自动恢复、原生输入及辅助功能。继续跟踪 R2 调权链路和 R3 独立实验确认。
- [ ] 真实行情比测 0/5 个交易日。真实财报核权、在线模型质量和费用验收仍独立进行。

### 项目进度

- [x] 确认[六个阶段与四次体验交付](development-1.0.0.md#releases)、[主智能体和三个子智能体的分工](development-agents-1.0.0.md)及正式版范围。
- [x] 将[96 项既有场景](acceptance-map-1.0.0.md)安排到各期，区分独立复核、局部验证、完整验收和真实观察。
- [x] 确认 [P0 实施方案](p0-1.0.0.md)、[技术路线与拟建目录](p0-architecture-1.0.0.md)和[验收方法](p0-acceptance-1.0.0.md)。P0 离线开发已启动。
- [x] 确认[桌面平台计划](ROADMAP.md#platforms)。首测 Ubuntu，按 x86_64（amd64）准备，后续适配 Windows 和 macOS。
- [x] 完成[开工前核对](p0-1.0.0.md#start)。核实开发工具和 Ubuntu amd64 容器基础环境，建立四个工作树，选定离线样本与测量口径。
- [x] 锁定依赖并准备[可运行的离线样本](https://github.com/agtaguero/Stock/blob/feature/p0-core/docs/running.md)。提交 895554a、217037e、95a78d7、af07edc，四个方向已合流。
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

[内部演示手册](p1-research.md) · [19 项离线证据](evidence/p1/README.md#cases) · [采购初筛](market-sourcing-p1.md)。以下勾选仅代表已实现并有回归的离线子项。独立角色复核及分期验收仍单列。

- [x] P1-Core 离线部分　f6a7418、d027c28、35bba7b、5734400 完成持久任务、唯一调度者、窗口租约、命令幂等、并发预留、跨月核账和迟到回执追溯。
- [x] P1-Desktop 离线部分　1f41d56、c835b4c、ae67d45、4cb3f7a、87888f1 提供独立安装包、七项授权、明确启动、队列、暂停与停止、断线回执、报告、历史账单和日志。
- [x] P1-Data 固定样例　61c42b9、5734400 从本地财务批次核对原版和更正，拒绝错字段、错单位与目录越权。8f480c6 提供来源对照与回填试算。
- [x] P1-Research 固定回执　f6a7418、61c42b9 完成单队立题、复核、封存、模型与工具版本校验及存档费用复算。
- [x] P1 联调　[三窗切股与研究同时运行](evidence/p1/desktop.md)、[研究与看盘共 720 轮](evidence/p1/cycles.md)、[同机共存、恢复副本撤权及回退](evidence/p1/README.md#installed)与[五日离线对照](../tests/performance/README.md#compare)已可复验。
- [ ] 按[分工](development-agents-1.0.0.md#p1)完成独立角色复核，补验真机休眠、其他授权输入与定时触发。
- [ ] 获取分用途书面许可，另行确认本机、独立 Linux 和无人值守的模型资格、真实用量与账单。只验证了本机模型的合成输入。未开通云端调用、付费或业务数据外发。
- [ ] P2 复验 C 队独立许可和工具隔离，P3 复验迟到结果不能下单、不能补交易。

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
