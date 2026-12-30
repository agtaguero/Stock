# 观潮 · 更新日志

产品版本与设计迭代分别记载。正式发布后在此保留对应版本的变更及发布链接。

## 1.0.0 · 未发布

### 2026-12-30 · 1.0.0-alpha.1.p1.7 内部验证

- 将[离线复核包](docs/running.md#单独阅读复核资料)纳入文档构建。打包时检查静态链接、附件和页内跳转。另附[模型停选复测](docs/evidence/p17/abstention.md)的 1,536 条明细与逐组对照。
- 新增[单季利润核对](docs/evidence/p17/quarters.md)与练习 13。选择两个截止日，将合并累计拆成单季，保留同日冲突和缺项。在七条历史摘录中核对更正前后三期累计，并与年报四个单季数逐一比较。

- 新增[本机周线核对页](docs/evidence/p17/weekly.md)与练习 11、12。先按日历检查开市日，再核对四项价格、股数与成交额。三周历史片段中有一周完整，科学计数的金额按末位精度单列。导出的周线示例附周期列，防止误作日线导入。
- [并发读表与看盘](docs/evidence/p17/performance.md)按同机四轮配对。读表阶段由每分钟 410.3 对提高到 559.5 对，保留 10 笔显示等待超过 200 毫秒的记录。
- 增加[离线复核资料包生成器](docs/running.md#单独阅读复核资料)与[八小时采样图生成器](tests/performance/README.md#把五轮八小时放在同一张时间图里)。
- [核对刊发日和交易日](docs/evidence/p17/periodicals.md)的脚本按材料标明的日期和星期核验，区分行情表直接标日和正文推定。配套文件 10 只用于脚本。
- [Ubuntu 构建曾在下载依赖时超时](https://github.com/agtaguero/Stock/actions/runs/52633931494)。为下载单独限时，失败后用 Ubuntu 官方归档重试一次。保留包校验、完整测试和 30 分钟总时限。
- [纯现金分派核对](docs/evidence/p17/cash.md)作为试用包之外的独立附件，支持公告指定的折算值。找回当时实施公告，复核公开日线的前收差异。
- [桌面性能页生成器](tests/performance/README.md#重建桌面性能页)逐项对照日常操作、三窗、历史、动画、内存和同机回环，支持逐轮查看及导出。
- [安装版复测](docs/evidence/p17/memory.md#安装版复测)附逐点交互图。两版各读 2,400 对虚构报表，P1.7 总用时缩短 25.6%，进程树 PSS 采样峰值的平均数降低 14.8%。
- 增加[分钟线核对页](docs/evidence/p17/minutes.md)。逐个查看缺行、零成交和竞价记录，试算 09:30 是否计入，换算成交量和金额后核对同一天的日线。
- 试用包增加[模型选择行号的逐组对照](docs/evidence/p17/models.md)。核对 1,536 次练习并另测安装版按钮。保留 339 次行号不符和 2 次其他回执不符。
- [14 组交互对照](docs/evidence/p17/review.md)包含 4.1.1 原型和两份安装版。复现同名样本选错日期，复核八项交互问题，附离线查看与重测方法。
- 增加[手册](docs/evidence/p17/guide.pdf)、[安装版演示](docs/evidence/p17/walkthrough.mp4)和[简中字幕](docs/evidence/p17/walkthrough.zh-CN.srt)，用两份虚构记录复算涨跌幅。[五条升级与回退路径](docs/evidence/p17/installed.md)已在隔离库核对。
- 日线预览增加[文件前收和涨跌幅](docs/evidence/p17/README.md)。原文件另给涨跌额或涨跌幅时，逐行核对并标明第一处异常的序号。预览与整表核对均保留原来的价格与单位。
- 数值不同的前六条可展开查看文件值和重算值。按原文件顺序计数，同一行的两个差异并列显示，缺少前收的记录只做提醒。明细不保存。
- 中文摘录表也接受「归属于母公司所有者的净利润」。与「归母净利润」「归属于母公司股东的净利润」只可选其一。表头逐字核对，无需模型。
- 核对[公开历史示例](docs/evidence/p17/public.md)与另制的差异副本。试用包增加模型三种名称对照和双路覆盖练习。
- [利润表解析](docs/evidence/p17/parse.md)减少重复校验和行复制。四种输入交替测量并核对序列化结果。补充控制行号与干扰项的[本机模型试验](tests/performance/README.md#科目名称与行号谁放在前面)。
- 利润表经主进程和预加载脚本传递时保留文本，窗口接收时校验。[两组对照](docs/evidence/p17/memory.md)记录连续读表到停读 60 秒的变化。日线与报表共用的读表步骤减少字符串转换。
- Linux Wayland 移除副屏后，可从主窗[找回指定副窗](docs/evidence/p17/displays.md)。支持倍率相同但标题栏超出可见区域的情形，替换前再次核对两个窗口的选股、时间和联动状态。
- 试用包新增[08 与 09 虚构日线](docs/evidence/p17/examples/README.md)。自动检查两种格式换算后的七项数值与单侧提示，关闭预览后资料库仍为空。安装目录和数据库格式沿用上一版。

### 2026-12-30 · 1.0.0-alpha.1.p1.6 内部验证

- [核对三种名称](docs/evidence/p16/family.md)，记录同组两种提示的 384 次结果和逐字匹配对照。未变更桌面模型提示。
- [大表压力实测](docs/evidence/p16/performance.md)完成 11,339 次双文件任务，另查 2,880 个逐秒画面和 805 次本机模型核验。
- [五日核对工具](tests/performance/README.md#同一时点有几路合格)可按同一只证券、同一检查点对齐两路观测，另存离线页并筛选导出。补充[三种科目名的模型试题](tests/performance/README.md#换一个科目名再试)。
- 在[Ubuntu 安装版](docs/evidence/p16/installed.md)核对康芝药业和赛诺医疗的原披露与更正。逐项保留缺值和舍入差异。65 项桌面用例与四条旧版备份回退路径通过。
- 增加[离线公告摘录助手](docs/evidence/p16/excerpt.md)。从一到三列的利润表中手选取数列，核对后导出 CSV。每次改动都需要重新确认。
- 用[中文公告摘录](docs/evidence/p16/examples/disclosure-template.csv)记录每条披露的单位和口径。[同一文件或两份本机文件](docs/evidence/p16/README.md)逐项核对利润与每股收益，支持精确折算和反向查看。缺项、未确认单位、日期和公司类型各自处理。
- 两种本机协议增加「全称辨认」。模型只接收两份固定的虚构目录和题目说明。应用根据行号核对科目再取金额，错误时停止。
- 包含下述跨屏阅读位置修复。随包提供[10 页操作手册](docs/evidence/p16/guide.pdf)、[13 章演示](docs/evidence/p16/walkthrough.mp4)、[本机模型核对记录](docs/evidence/p16/models.md)、两份空表头、七份合成文件和 P1.5 资料。

### 2026-12-30 · 跨屏阅读修复，尚未发布

- 保留同一盘口在 1、1.25、2 倍缩放切换时的阅读位置，用户主动回到顶部时尊重该选择。补充单测与[三个联动模式的虚拟双屏测试](https://github.com/agtaguero/Stock/actions/runs/52592552426)。外屏移除后的比例残留仍需处理。

### 2026-12-30 · 1.0.0-alpha.1.p1.5 内部验证

- [复核 15 个公开样本的涨跌幅](docs/evidence/p15/installed-data.md#用报纸核对一个重合交易日)。修正上半年投资者保护报告的标题，保留除息年份冲突。[本机评测](docs/evidence/p15/models.md)区分抄录回执未通过和行号错误。
- 增加[逐组查看本机答题情况](docs/evidence/p15/model-checks.html)与[同机安装版对照](docs/evidence/p15/ubuntu.md)。P0 与修订版轮换四轮，另交替重开 100 对。增补主线程追踪和[跨屏观察](docs/evidence/p15/displays.md)。
- 在同一组虚构题上单独对照 384 次简称和全称，将每轮的错误组号和重复性列入[本机模型记录](docs/evidence/p15/models.md)。
- GitHub Actions 在验证两个安装文件后，将[18 页操作手册](docs/evidence/p15/guide.pdf)、带字幕的示范、两份离线交互页面、[六份虚构样例](docs/evidence/p15/examples/README.md)和空模板放入同一测试包。清单覆盖全部 16 个交付文件。
- 在「数据中心 → 本机接入」加入[整表核对](docs/evidence/p15/README.md)。对两份文件按证券和日期取并集，可按差异原因、代码和页码查看，保留原有图表页的版本核对。
- [复核三个报告期的更正与舍入](docs/evidence/p15/installed-data.md#三个报告期的更正与舍入)，记录[120 笔并发与 24 组可控停顿](docs/evidence/p15/performance.md)。
- [利润表核对](docs/evidence/p15/income.md)区分公告日、实际公告日、合并和母公司口径。保留缺失项与同一期间的不同记录，按原始十进制数验算。
- 播放按单调时钟安排下一笔。短时延误分多笔追回，单次最多缩短一成。迟到整整一个周期或更久时重新计时。为日线解析加入文件内缓存和分段让出执行的机制。性能测试增加播放全程最大偏差和整表并发负载。
- 新增独立行号题，覆盖更正前后目标位置相同或改变、金额相同但科目不同的情况。默认只跑离线验证。[四种配置实测](docs/evidence/p15/models.md)保留未通过的 31 组，未更改默认提示。
- [公开历史样本](docs/evidence/p15/installed-data.md)区分原始日线、拆股调整和缺少口径的文件。两张表的 40 项显示值相同，仍未放行整表核对。
- 加入[离线计时图生成器](tests/performance/README.md#从测量记录生成播放对照图)，可查看任意一笔、切换转交与显示时刻、导出当前曲线。

### 2026-12-30 · 1.0.0-alpha.1.p1.4 内部试用

- [按 4.1.1 评审复核桌面](docs/evidence/p14/README.md)。回看保留所在工作区，逐项移动时间。统一搜索焦点和选中标记，加入当时可见的记录。各工作区有独立空状态，窄窗恢复阅读位置。
- 分开研究时段与验证、决定节点。新增四队进度、净收益与成本试算、86 个留出样本和 10 项模拟持仓。账户按部分成交时点更新。均为合成演示。
- [日 K 默认显示 80 根](docs/evidence/p14/charts.md)，支持缩放、平移和记忆视野。比较收起右栏，图例可锁定，增加同一分钟的读数表。减少换尺期间的主线程重画。
- [本机日线](docs/evidence/p14/data.md)支持三类来源、四种输入，按来源和版本保留修订。可按代码与截止交易日查图，在两版之间核对七项读数。附[五份虚构样例](docs/evidence/p14/examples/README.md)。
- 只在手动触发时用两份专用虚构财报[核验 llama.cpp 或 Ollama](docs/evidence/p14/models.md)，记录金额与原文行号的错误组。研究演练仍使用固定回执。
- [复测重连和并发](docs/evidence/p14/performance.md)，逐秒核对快照与推送内容。副窗比例异常可手动重新适配。实际屏幕与自动恢复仍待验证。
- [Ubuntu 安装版对照](docs/evidence/p14/ubuntu.md)完成四轮各四项测试，保留重启最慢值、长帧与并发任务边界。
- 数据库升级到第 4 版。沿用 P1 目录，安装前请[创建备份](docs/running.md#备份与恢复)，回退使用原程序和原备份。测试包未签名，无实时行情、云端计费或实盘交易。

### 2026-12-29 · 1.0.0-alpha.1.p1.3 内部演示

- 合入 P0 八小时长测与低并发结果，在 P1 测试机[分开复验两版服务启动和三种动效](docs/evidence/p1/desktop.md#joined)。原交付机的慢启动和显示延迟仍需真机复查。
- [同机对照 P0 与 P1.3](docs/evidence/p1/desktop.md)的启动、切股、五种周期和三窗并发。修正缩窗后过早采样的问题，保留失败记录。在研究进行中核对 800 次有效切股。
- [看盘与研究同跑](docs/evidence/p1/cycles.md)两组各 360 轮，累计重启后台 30 次，复读全部计划与账单。另在卸载 P1 后复验 P0 的主副窗，重装后检查两个版本独立退出。
- [50 秒中文操作视频](docs/evidence/p1/walkthrough.mp4)从首次演示走到原报告、更正、日志和模拟账单，附[逐段说明和字幕](docs/evidence/p1/README.md#不安装也能看完一次研究)。
- 修复 P1.2 在 X11 上仍沿用 P0 窗口类的问题。Electron 应用名和启动器均用 `guanchao-stock-p1`。[桌面验证](tests/e2e/platform.spec.ts)直接读取实际窗口的 `WM_CLASS`。在 P1.2 的基础上升级，原 P1 资料目录保持不变。
- 在 [Ubuntu 双版本实装](docs/evidence/p1/README.md#installed)后复验 X11、Wayland 与 Orca 朗读文字。补充 [P0 备份升级及回退](tests/platform/README.md#从-p0-备份升级副本并回退)，恢复中的 P1 计划只允许核账，必须重新授权才能再次研究。
- 在[独立服务进程暂停与恢复](docs/evidence/p1/storage.md#suspend)时检查前台租约、后台授权、未知回执及计划到期。GitHub Actions 在安装后对包内服务执行相同检查。

### 2026-12-29 · 1.0.0-alpha.1.p1.2 内部演示

- 提供[单队离线研究](docs/p1-research.md)。同一公告三次送达只立一次题，更正触发一次复查。保留两版金额、可见时点和证据。拒绝同号冲突、错单位和只读目录越权。
- 七项授权默认关闭。明确启动后可暂停、继续、停止与撤权。控制操作记录发出、收到、确认时间，重开后只查询未确认操作。关窗后能否继续取决于对应后台授权。
- 增加六种固定场景、按计划翻页的历史报告、日志与模拟账单。验证[预算竞争、跨月及进程中断](docs/evidence/p1/storage.md)。无真实模型、资金、行情或委托通道。
- 在早期 P1.1 的基础上分离 P1.2 的安装名、桌面标识和程序目录，默认数据继续用 `GuanchaoStock-P1`。[试用新版](docs/running.md)时避免将 P0 原目录交给新版服务。P1 数据库为 v3，恢复副本需重新授权。
- 新增[8 页试用手册](docs/evidence/p1/guide.pdf)、[19 项离线对照](docs/evidence/p1/README.md)和[数据来源、价格、授权与回填估算](docs/market-sourcing-p1.md)。本次是分支内测，未发布正式版。
- 增加[五日行情离线对照](tests/performance/README.md#compare)，相同上游单列，按用途核对每个时段的有效覆盖。缺测不移出分母，未开通产品不计分。

### 2026-12-29 · P0

- 交付 [1.0.0-alpha.1 离线测试包](https://github.com/agtaguero/Stock/blob/feature/p0-core/docs/running.md)。Ubuntu 24.04 amd64，支持本机和独立后台。提供[离线试用手册](docs/evidence/p0/guide.pdf)、[17 张实测截图和 19 项场景结论](docs/evidence/p0/README.md)、[性能记录](docs/evidence/p0/performance.md)及[按用途核对的来源清单](docs/evidence/p0/sources.md)。未签名，未发布正式版。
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
