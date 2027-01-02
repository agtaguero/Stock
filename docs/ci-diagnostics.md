# 观潮 CI 首跑统计与桌面失败复测

## 查看最近的应用检查

集成分支推送时，[应用工作流](../.github/workflows/application.yml)在构建作业末尾汇总已结束的 20 次运行，当前运行不在其中。手动运行可勾选 `report_health`，其余开关保持原来的默认值。统计只读取 GitHub 元数据。单独看统计无需启动新构建。

在仓库根目录使用已有 GitHub CLI 的 Actions 只读权限。

```bash
pnpm ci:health
pnpm ci:health --limit 100 --json
```

[统计脚本](../infrastructure/development/ci_health.py)从 `agtaguero/Stock` 的 `application.yml` 读取最近 1 至 100 次已结束运行，按推送（含标签）、PR、手动运行分组。不会下载作业日志、安装包或行情。读取受限、来源不符、缺少首轮作业或单次运行超过 100 个作业时，缺少完整数据的运行单列，命令返回非零。辅助统计或诊断无法完成时，保留原测试结论。

| 指标 | 计算方法 |
| --- | --- |
| 首过率 | 首次通过数除以首次通过数与失败数之和。超时计入失败，取消和其他结论单列。 |
| 耗时 | 从创建运行到首轮最后一项有效作业结束，含排队。仅统计首跑成功，报告中位数及最近秩 P90。 |
| 重跑与恢复 | 累加每次运行的额外尝试次数。首轮失败、最终成功的运行计作恢复，保留首次失败及对应链接。 |
| 作业分钟 | 跨尝试按作业名、开始和结束时刻去重，累加实际作业时长。排除跳过和未分配机器的取消占位。不能据此结算费用。 |
| 静态复用 | 只统计已查询集成基准、完成预检且同时有两组标记的首跑。分别计 Python 和桌面命中。查询回退且实际执行检查时计作未命中，旧版无标记时不计。 |
| 失败环节 | 每次只取首轮最早出错的步骤，按固定类别归组。联网验证失败也可能源于界面或断言问题，重跑恢复本身不能证明外部服务异常。 |

例如[这次 22.04 窄窗检查](https://github.com/agtaguero/Stock/actions/runs/53177598356/attempts/1)重跑后通过，仍计入桌面首败。后续有[缩窗布局复验](evidence/p19/workspace-width.md)。[另一次取消](https://github.com/agtaguero/Stock/actions/runs/53113162921)的后续作业没有运行器且结束时刻早一秒，已运行的前序作业仍计时。

## 按改动选择桌面用例

[合并前后的双系统实测](evidence/p19/ci-ubuntu.md)分别记录等待、作业总时长和两套系统实际重叠的时段。另用日线图和投研回执各一次真实推送核对选中的用例。

P1-C 只调整 Ubuntu 24.04 的 X11 业务回归。普通 PR 仍在 24.04 解包，推送仍由 22.04 和 24.04 实装同一份包。22.04 始终运行完整验收。两套系统原有的后台与桌面单测、安装和启动、窗口、Wayland、输入法、辅助功能、失败诊断均保留。

从仓库根目录运行 `pnpm ci:plan HEAD^ HEAD`，也可以换成两个本地提交号。命令只预览两个提交之间的文件差异。Actions 还会检查事件来源和实际检出的提交。

| 范围 | 允许的改动 | 24.04 X11 用例数 |
| --- | --- | ---: |
| `quotes` | 行情页面、行情桌面用例或其模拟响应 | 151 |
| `pilot` | 投研演练页面或对应桌面用例 | 149 |
| `core` | 仅指定说明、证据截图、独立测试或性能报告 | 88 |
| `full` | 共享代码、跨模块、平台、后台、工作流、依赖、打包或未列明的改动 | 212 |

表中数量以 [f23b725](https://github.com/agtaguero/Stock/commit/f23b725095896f3a5d47f6161c3ca3b1f1d367ae) 的测试清单为基准。仅 `quotes.spec.ts` 和 `pilot19.spec.ts` 可能减少用例，改动所在套件完整执行。两个套件各有四个 `@ci-core` 用例，涵盖行情查询、日期、窄窗、回执、键盘入口、资料权限和跨年重放。其他文件全部保留。测试数量随新增用例变化，选择规则不依赖行号。

[选择脚本](../infrastructure/development/ci_scope.py)只在同仓、目标为 `feature/*` 或 `ci/*` 的 PR，以及 `feature/*` 推送上允许精简。PR 取两层 Git 历史，核对合并提交的两个父提交，比较目标分支与实际合并结果。开发分支推送取四层历史，要求推送前的提交位于当前提交向前最多三步的第一父链上。比较整个批次的净改动，无须额外令牌或远程文件列表。

- `core` 路径可伴随单一业务组。包括指定说明、`docs/evidence` 下的 PNG、指定单测、仍完整运行的独立桌面测试和性能报告脚本。应用或测试读取的 JSON、CSV、共享进程工具、共享日线解析器和主窗入口仍触发全量。
- 手动运行、主分支和发布分支、标签、外部 PR、强推、新分支、第一父链超过三步的推送、删除、改名、特殊文件、超过 64 个文件、空差异或无法核对历史时均走全量。PR 原有文档忽略规则不变。
- 只将固定范围名传入测试步骤。全量与按改动回归分别记录，首个失败都会终止测试并保留脱敏记录。按改动回归不能通过[发布核验](ubuntu-releases.md)。需要全量时可手动运行同一提交，默认不联网查行情。

`pnpm ci:health --json` 中的 `x11` 按触发方式区分 `full` 和 `scoped`。只统计首轮中可以确认两项步骤且恰有一项执行的记录。时间从该步骤开始到成功结束，排队、构建和其他步骤另计。旧工作流不参与这项比较。

以 [f23b725](https://github.com/agtaguero/Stock/commit/f23b725095896f3a5d47f6161c3ca3b1f1d367ae) 为起点，按 `git rev-list --no-merges --max-count=400 f23b725` 逐个与父提交比较。文件规则选出 179 次核心、9 次行情、14 次投研和 198 次全量。这里未模拟事件过滤，文档 PR 可能根本不会触发运行。

按推送批次看，命中比例更低。取[较早](https://github.com/agtaguero/Stock/actions/runs/52424370019)至[最近](https://github.com/agtaguero/Stock/actions/runs/53220958528)的 196 次应用工作流推送记录，筛出 143 次 `feature/*` 推送。按分支配对相邻记录，排除 7 个起点、11 组历史不全和 1 组不在同一第一父链的记录。剩余 124 组中，20 组可用核心范围，104 组仍需全量。相邻运行只用于近似推送边界，线上以事件的 `before` 和 `after` 为准。

按[此前 24.04 安装作业](https://github.com/agtaguero/Stock/actions/runs/53243517225/job/164886125322)中 212 个 X11 用例逐项累加，未保留的用例在行情、投研、核心三种范围下分别约占 229、143、372 秒。这是历史用例耗时估算。22.04 仍并行跑全量，实际等待时间取决于最后结束的作业。

## 双系统并行验收

P1-B 使用 [GitHub Actions 作业依赖](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idneeds)和[同次运行的构建产物](https://docs.github.com/en/actions/tutorials/store-and-share-data)。普通 PR 保留单一 `offline` 检查，在工作区解包核对资源并运行桌面测试，不安装系统包，不上传试用包。推送、标签和手动运行按下表执行。

| 作业 | 执行条件 | 负责的检查 |
| --- | --- | --- |
| `build` | 进入应用工作流 | 预检、后台与桌面单测、构建一次、核验试用包、记录清单和桌面归档的 SHA-256 |
| `noble` | 构建通过 | Ubuntu 24.04 实装，核对原始归档，独立从源码复算桌面资源，验证交互及进程暂停恢复 |
| `jammy` | 构建通过，与 `noble` 并行 | Ubuntu 22.04 实装，默认独立虚拟机，验证 X11、Weston、Mutter、输入法与辅助功能并保存实测记录 |
| `market_noble` | 两套离线验收均通过，手动选择了至少一项 `sample_*` | 在新的 24.04 环境安装同一份包，按所选项目复验公开示例 |
| `market_jammy` | 上一项手动行情通过 | 在新的 22.04 环境安装同一份包，使用相同选项复验。两套系统顺序发起请求 |

所有安装作业先核对构建传来的清单摘要、文件内容和提交号。24.04 的资源复算不会重新打包。升级回退仍由两套离线作业分别执行。`quick_quote`、`compare_entry`、`capture_samples` 和 `report_health` 不开启行情查询。联网作业沿用[请求窗口](../tests/platform/sample_window.py)，不收集桌面诊断，不做自动重试。

只看总结果会把手动行情失败和离线失败混在一起。`pnpm ci:health --json` 的 `split` 只统计采用以上作业安排的首轮。PR 与历史串行运行仍计入总表。离线耗时从运行创建到两套系统均结束，含排队和构建。行情耗时从第一项联网作业开始到第二项结束，未启动时不计。任一必要作业失败，整次运行仍计为失败。

`split.overlap_median_s` 是离线首过时两个安装作业的执行时间交集中位数。运行器排队会影响交集。评估前后差异时，对照相同触发方式和手动选项下的总耗时与累计作业分钟，单次重叠时长不能直接折算成节省的分钟或费用。

只重跑失败作业时，先核对同次运行的原包仍在保留期内。若清单、提交或来源不一致，重新对该提交执行完整构建。需要联网检查的版本必须在同次运行中满足[对应的发布条件](ubuntu-releases.md)。

## 从失败记录复测

在 Actions 的失败作业摘要查看用例位置。需要详细信息时，下载同次尝试的 `stock-ui-运行号-尝试号-作业名`，保留三天。每份记录只对应那轮 Playwright 的首个失败。

- `failure.json` 记录文件名、用例起始行、测试会话、重复序号、耗时和最多 20 步操作。优先截到第一个有错误的步骤。行号为空表示该操作来自辅助代码或无定位信息。
- `window.svg` 是关闭前主窗口的脱敏布局图。橙色表示焦点，深色表示对话框，绿色表示输入控件，紫色表示已选状态，灰色表示其他控件。最多绘出 160 个控件。页面已关闭、无主窗或采集超时可能只有步骤信息。
- [采集器](../tests/platform/ci-reporter.ts)只接收测试里的离线合成页面。关闭前在内存中暂存几何信息，失败时才生成记录。[导出程序](../tests/platform/ci-evidence.mjs)在宿主机重新校验字段、枚举、尺寸和长度，最多读取 32 KiB。22.04 虚拟机先取记录，再清理。只上传这两个指定文件。
- 诊断不读取页面文字、输入值、原始像素、请求、账号、凭据或异常正文。不要上传整个 `test-results`、原始截图或 Playwright trace。联网行情与模型接口不接入此采集。启动前失败或非 Playwright 步骤中断时查看原步骤。

在失败提交的独立工作区按[源码说明](../README.md#从源码快速启动)准备依赖和桌面构建。使用有图形会话的 Ubuntu，或在命令前加 `xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp'`。使用已安装版时按[系统复验说明](../tests/platform/README.md)设置 `GUANCHAO_APP`。复现 Wayland 问题应使用同一系统及对应合成器。

```bash
pnpm build
pnpm ci:repro tests/e2e/quotes.spec.ts:2656 3
pnpm ci:repro tests/e2e/pilot19.spec.ts:926 3
pnpm ci:repro tests/e2e/review.spec.ts:324 3
```

以上行号对应 [43b0bfd](https://github.com/agtaguero/Stock/commit/43b0bfd5d9762dd03648da02b49e0365466766a5)。优先使用失败摘要提供的行号。每次只接受一处桌面测试位置，重复 2 至 10 次，默认 3 次。使用单个工作进程、独立临时目录和原有断言，关闭自动重试。任一次失败都返回非零，不会修改已有运行。结束时清理临时测试输出，若有脱敏记录则打印保留位置。

## 2027-01-02 复验

使用 `--limit 100 --json` 读取从[较早一次](https://github.com/agtaguero/Stock/actions/runs/53091715635)到[最近一次](https://github.com/agtaguero/Stock/actions/runs/53220958528)的应用运行。共 88 次首次通过、10 次首次失败、2 次取消，完整记录 100 份。首过率 89.8%，其中 4 次首败后来重跑通过。首跑通过的中位用时 39 分 22 秒，P90 为 45 分 11 秒。样本横跨 P0 合并前后，也包含不同触发方式，只用作统计复核。该窗口还没有两组复用标记，不能把缺少标记解读为没有复用。

在隔离的 Debian Xorg 测试屏上，以上三个用例各独立运行三次，均通过。另在临时合成用例中让首次输入值断言失败、随后两次通过，命令以 1 退出。导出的记录保留了首次失败的操作和焦点位置，没有包含刻意设置的标题、选择器、输入值或断言值。未改动历史测试的断言、超时或重试次数。

## 本地验证

```bash
.venv/bin/python -m pytest -q tests/integration/test_ci_{scope,health,parallel,preflight}.py
pnpm exec vitest run tests/platform/ci-reporter.test.ts
python3 -m unittest discover -s infrastructure/releases
```

[GitHub 作业接口](https://docs.github.com/en/rest/actions/workflow-jobs)用于区分各次尝试。[Playwright Reporter](https://playwright.dev/docs/api/class-reporter)和[步骤信息](https://playwright.dev/docs/api/class-teststep)用于生成操作顺序。统计与诊断均不替代[构建预检](ci-preflight.md)、双系统安装或发布校验。
