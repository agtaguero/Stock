# P0 本机 HTTP 混合负载

[两轮长测与启动结果](../../docs/evidence/p19/performance.md)可在本地从八份完整轨迹和一份独立启动文件复算。使用[原生和页内输入规程](inputs-p19.md)末尾的命令检查页面与表格。

**P1.9**　[原生选文件与页内构造文件的分组方案](inputs-p19.md)记录两万行日线首次核对、末页、切股、相邻更新间隔、PSS 和回收后的输入框。沿用下方历史方法复查旧版时请使用对应脚本版本。

**P0 分进程复测**　[按同一次读数分摊内存](process-memory.md)对照 P1.9 和 P1.9.8。额外记录六类进程的匿名与文件页面、独占部分和更替情况。两版原规程的历史文件仍按原字段复算。

[四组原始记录](../../docs/evidence/p19/performance/process-split.md)和[顺序互换](../../docs/evidence/p19/performance/process-reverse.md)可用 Python 3.12 在仓库根目录运行 `python3.12 -EBS -m tests.performance.role_page` 复算。另用 `node tests/platform/p19-processes.mjs` 检验断网浏览器，需准备项目桌面依赖并指定 `CHROMIUM_BIN`。

在仓库根目录运行。需要已安装开发依赖的 Python 3.12 环境及本机回环监听能力。脚本在临时目录启动源码版后台，使用随机端口和一次性密钥，结束后关闭进程并清理数据。没有远程服务参数。

```bash
uv run pytest tests/performance
uv run python tests/performance/http_mix.py --restarts 1 --samples 5
mkdir -p tmp
uv run python tests/performance/http_mix.py --restarts 20 --samples 100 > tmp/p0-http.json
```

## 采集边界

- 固定 2026 年 12 月 29 日 14:32:08。先取 13 只演示证券快照，再查 DEMO01 一日分时。验证 213 根数据、最后一根未完成、现价 35.58 元和累计 22,231,600 股。
- `initial` 使用全新数据目录。其余 `restart` 重用该目录，每次重启后台后先检查健康状态，再记录两个接口的首次访问。服务就绪时长从创建子进程算至收到端口，不含桌面，也不保证操作系统缓存为空。
- 最后一次重启后，先跑 `baseline` 对照。再请求 `POST /v1/verify` 的 `stress` 任务，核验工作进程的 5,000 条合成报价、5,000 条历史记录及确定性结果摘要。两组都在每对 GET 后读一次健康状态。
- `mixed` 只接纳前后均确认服务计算锁被该次任务占用的请求对。跨出区间的请求保留在 `unconfirmed`，随后另行补采。占锁期包含工作进程启停。每次工作结束确认锁释放并再查询一轮，记为 `recovery`，该项仅查看计算结束后的可用性。
- 报价和历史各 5,000 条的规模仅在工作进程内生效。该脚本不能验证 5,000 行桌面渲染、跨主机延迟、WebSocket 重连或 8 小时运行。

## 阅读报告

`raw` 保存每次请求的开始偏移、耗时、响应字节数及结果状态。计时从发起 HTTP 请求到收到完整正文，后续 JSON 校验失败单列。任务响应的工作进程资源放在 `worker`，主服务的 Linux RSS、线程和文件描述符采样放在 `server_samples`，不将多进程内存相加。

`summary` 按场景分别列出总数、有效数、超时、失败、中位数、最近秩 P95 和最大值。短测保留 `insufficient_samples` 提醒。退出码 0 表示采集完成且全部响应正确，性能目标仍须结合平台、样本数和正式安装版另行验收。

### 同样的计时改用独立发行包

```bash
mkdir -p tmp/independent
tar -xzf release/stock-server-1.0.0-alpha.1-linux-amd64.tar.gz -C tmp/independent
.venv/bin/python tests/performance/http_mix.py --restarts 20 --samples 100 \
  --server tmp/independent/stock-server/stock-server > tmp/standalone.json
```

`--server` 选用已校验的本机可执行文件，仍只监听回环地址的临时端口。报告附可执行文件的 SHA-256。完整包身份另查同批 `SHA256SUMS`。

## Linux 桌面计时与长测

准备 Node 24 和锁定的 Playwright 依赖。在普通用户的本机桌面会话运行。实际安装版本用 `GUANCHAO_APP` 指向可执行文件，省略则使用当前工作树最近一次 `pnpm build` 的产物。不要在脚本里填写真实用户主目录或服务密钥。脚本在 `tmp/` 下新建独立资料库，结束时清理。仅在自己启动的 Electron 后代中，用父进程号、桌面参数和本次专用数据目录三项同时选中本机服务，发送 SIGTERM 模拟服务重启。

```bash
mkdir -p tmp
export GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1
node tests/performance/desktop.mjs 100 20 > tmp/desktop.jsonl
.venv/bin/python -m tests.performance.summary desktop tmp/desktop.jsonl
node tests/performance/soak.mjs 28800 60 > tmp/soak.jsonl
.venv/bin/python -m tests.performance.summary soak tmp/soak.jsonl
```

- 桌面测试先启动一次空库，再在相同资料库重启 20 次。从启动到能用 Ctrl K 找到第一条正确结果为止，包含驱动开销。未清操作系统文件缓存。新记录单列进程启动到空自选提示出现的 `pre_search_ms`、首窗文档加载到提示出现的 `visible_ms`。使用页面默认 12 秒等待以保留慢样本，`ms` 仍计到正确检索结果，`launch_over_5s` 只统计重启，首次初始化另计。超过 5 秒的样本不会被截掉。失败和超时均单列。
- 用户输入以 DOM 事件捕获为起点。`ready_ms` 记录第一个读数、图表名称及画布或结果行就绪的动画帧，`next_ms` 记录再下一帧。二者用于估计呈现时间范围，不能测出实体屏幕的发光时刻。切股在预热后的 4 只虚构股票间循环。`search` 是日常 13 股库，`load` 是独立的 5,000 报价负载页。
- `drag` 持续按住月亮，走过 100 个不同坐标，核对滑块数值与可读文字。`release` 单次松手，等待后台确认时点与主图时点一致。`restart_to_tick` 从终止本机子服务起，等待中断提示、自动重连和下一条正确报价，再核对库标识与实例更换。该指标包括后台启动和演示流的 1 秒周期。
- 同时记录切股、拖动、计算期间滚动的帧间隔。间隔样本含等待输入时间。可设置 `xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp'` 作为 Node 命令前缀运行虚拟 X11。脚本在测试中使用软件绘制。隔离容器的 Chromium 沙箱例外只用于自动测试。
- 长测参数是总秒数和采样间隔。默认每分钟切股并播放约 30 秒，切到两个历史时点再回到现在，每 5 轮开关副窗，每 20 轮重启测试后台。第一轮就覆盖这两项。统计主进程及其后代在 `/proc` 的 PSS、线程、文件描述符及进程数，另核对业务订阅和工作槽。计算任务采用单槽、忙时拒绝，未设置等待队列。
- 采集器只记录计数和耗时。汇总器同时检查异常、关窗记录和取样完整性。`completed_8h` 与 `completed` 表示采集有效，其余指标须回到[验收手册](../../docs/p0-acceptance-1.0.0.md#performance)逐项判读。快速试跑未达到规定样本或时长时，汇总器仍输出结果并返回非零。

### 缩窗后什么时候读图宽

在相同屏幕和环境变量下运行 `node tests/performance/drawer-resize.mjs`。独立资料库、默认字号、100% 显示比例。应用从 1440 × 900 缩到 1180 × 757，再打开 W 面板并退出，共 50 轮。每轮记录浏览器发出事件时、拿到新视口宽度时、窄窗布局生效后、打开抽屉后与关闭后的图宽和右栏状态。前两次保留观察值，后三次必须都为 916 像素。

`desktop.mjs` 在计时前分别等右栏已收起和已展开。前者要看到 `data-right=false` 且页面没有检查面板，后者要看到 `data-right=true` 且内嵌面板可见。抽屉计时仍逐次要求主图等宽。另有[缩窗当刻按 W 的回归](../e2e/replay-input.spec.ts)覆盖布局完成之前的按键。

## 后台冷启动分段

```bash
.venv/bin/python -m tests.performance.startup 20 > tmp/startup.jsonl
.venv/bin/python -m tests.performance.summary startup tmp/startup.jsonl
```

[分段试验](startup.py)每轮另启一个源码进程并创建空库。先分组导入入口、Uvicorn、FastAPI、公共类型、存储和 API，再单独生成 14:32:08 的演示快照，供实际路由装配时复用。最后按服务生命周期打开新库。不监听端口。导入计时含各模块首批加载的其他依赖，结果随顺序变化。单调时钟 `wall_ms` 与进程 CPU 时间 `process_ms` 分列。每轮先求和，再计算分位数。漏测、顺序错误及少于 20 轮均不算完整。范围不含启动解释器、打包程序加载、端口绑定和桌面操作，不能用来代替整机冷启动。

## 单独核对换尺和减少动态

使用同一安装方式，Linux 需能读到本应用渲染进程的 `/proc/<pid>/schedstat`。在虚拟 X11 下可加上前述 `xvfb-run` 前缀。

```bash
node tests/performance/scale.mjs 10 > tmp/scale.jsonl
.venv/bin/python -m tests.performance.summary scale tmp/scale.jsonl
```

- 先把演示时点固定在 11:20:08，预热澄远动力和晨屿科技。每轮轮换普通动效、系统减少动态与静止对照的先后顺序。每种模式每轮 10 次，默认各 100 次。前两种交替切换 ±3% 和 ±10% 纵轴，静止组保持澄远动力。各次都等待至少 320 ms，再核对昨收水面位置差不超过 1 像素。记录不同模式的实际经过时间，静止组没有点击或换股，不可将不同组的总时长差全部归因于动画。
- `intervals_ms` 是每块的浏览器绘制回调间隔。用 Chromium 的两种独立 PerformanceObserver 观察长任务和长动画帧。两种观察与回调间隔不是一一对应。仅取起点落在本块采样时间内的记录。`tasks_ms` 的每项是相对开始时间和持续时间，`slow_ms` 依次为相对起点、持续时间、阻塞时长、开始渲染到结束的时间、浏览器归属的脚本耗时累计、其中强制样式和布局耗时。单位均为毫秒。没有渲染阶段或可归属脚本的对应项记为 0。
- `renderer_main_ms` 和 `queued_ms` 是读到的渲染主线程实际执行、等待 CPU 的累计时间差。只覆盖这个线程，未包含 GPU、后台、其他工作线程、物理显示延迟和虚拟机之外的调度。轮数不足、顺序不对、渲染进程更换、帧间隔与总时长不符都不能报为完整。短跑只用于确认环境。

## 逐秒推送和同机独立服务重连

准备同一提交的 Python 源码环境、桌面构建和 OpenSSL。桌面计时的变量与上节一致。此用例在临时目录生成只供本次运行使用的证书和随机访问凭据。使用同机回环 HTTPS 和 WSS，两端使用同一毫秒时钟。

```bash
node tests/performance/stream.mjs 100 20 > tmp/stream.jsonl
.venv/bin/python -m tests.performance.summary stream tmp/stream.jsonl
```

1. 前 100 个事件使用带计时钩子的源码服务。起点为进入真实行情回放函数的时刻，记录生成变更、主进程收到并转交、界面第一帧就绪与下一帧。逐条核对序号、股票、报价、标题、分时图和自选列表。`ipc_ms` 是变更生成后到主进程开始转交的时间，包含测试记录、序列化和传输。`render_ms` 从开始转交到界面就绪，含进程间传输。`full_detail_requests` 统计上述事件中另行获取整段历史的次数。
   `thread_ms` 是后台生成增量的当前线程 CPU 时间，`wall_ms` 用单调时钟记录同一段实际经过的时间。两项应当全程同时存在，或在旧版测量中同时不存在。两者之差可能包含调度等待、其他线程、锁、存储和外部负载，不能单凭差值判断原因。
2. 接着关闭服务，用同一地址、资料库和凭据重启 20 次。设置 `GUANCHAO_APP` 时从第二个服务进程起使用包内原版后台。每次都要看到中断提示，并验证服务实例已更换、资料库未变、只有一个订阅、首个新序号和完整快照一致。`restart_ms` 包含关停、重启至服务报告可用的时间，`next_ms` 从报告可用至复核首个新值后的下一帧，`total_ms` 包含前两段。
3. 时钟每秒走一步。若校验期间又收到行情，用 `extra` 单列并逐条校验序号。连续性、画面内容、时间先后或样本数不符合时，不接受为完整测量。这里的端到端数据来自同机演示，不能外推到真实行情源或跨机延迟。

## 本机历史查询

```bash
mkdir -p tmp
GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1 node tests/performance/history.mjs 100 > tmp/history.jsonl
.venv/bin/python -m tests.performance.summary history tmp/history.jsonl
```

每轮均重启桌面和随包后台，使用同一空自选目录。对 DEMO01 在 14:32:08 的分时、五日、日、周、月分别发起首次查询和紧接着的复查，共 1,000 次。每轮轮换起始周期。分时 213 根，五日 1,165 根（前四日各 238 根），日 K 483 根，周 K 104 根，月 K 24 根。逐次核对首尾时间、报价、成交量和未完结标识。

按渲染进程同一时钟从调用开始计到桥接返回完整结果，包含 IPC 与本机 HTTP，跳过 React 已完成画面缓存。首次查询指当前进程第一次访问对应周期，其他周期可共用当日输入，系统文件缓存未清空。该组计时单独于重启时间和画布绘制。缺失或乱序的查询对、错误行数、超时、未关闭或不足 100 轮均不得作为完整报告。

历史测量另记每轮启动时间，`launch` 从启动前计到空自选的「体验演示」可见，`visible` 从首窗文档加载完成后计到同一时点。两者分别保留超过 5 秒的次数，等待按钮使用与其余页面一致的 12 秒超时。启动后尚未进行搜索，不能代替 `desktop.mjs` 的冷启动结果。历史查询仍以服务完整返回为止，启动单列。旧格式允许没有这组启动记录，新格式要求每轮恰好一条、顺序一致，缺失、超时和失败均不能判作完整。

## 三窗口、历史回填与因子并发

```bash
mkdir -p tmp
GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1 node tests/performance/mixed.mjs 100 > tmp/mixed.jsonl
.venv/bin/python -m tests.performance.summary mixed tmp/mixed.jsonl
```

- 主窗依次切换 4 只已预热的演示股，副窗跟随。第三窗锁定时间，单独打开 5,000 只合成证券的负载检查，选用 300 只临时自选。每一秒核对新序号、时钟、第一只的预期价格和列表与主标题的一致性。合成行情与演示股分属两份输入。
- 按无后台计算、回填 19,278 条分钟记录、按相同批次复算同分钟量比、计算 5,000 条报价及 5,000 条历史分别计时。工作槽有且仅有一个，三类任务依次与切股并发。前后确认忙闲状态的切股每组各 100 次，跨越边界的观测标 `unconfirmed` 并单列，仍继续补测。结果校验还包括批次摘要、成交量、量比和固定负载摘要。
- `ready_ms` 从主窗选中到股票、时钟、价格、图表和选中行首次核对一致，`next_ms` 到下一绘制回调，`follow_ms` 到跟随窗核对后的下次绘制回调。三者使用同机时钟。渲染进程在绘制回调中观察到的状态不能直接推定实际显示器出光时刻。
- 回填开始后另做五次回看与副窗缩放，检查主窗、跟随窗及锁定窗的证券和时刻。每次记录工作槽是否**仍然**忙碌。关副窗后检查恢复单窗。保存每个阶段启动、采样、结束和恢复时的资源读数，不把离散采样值当作操作系统全程峰值。

### 三个窗口切股时同时运行 A 队研究

在 P1 安装版另测一组。默认命令保持原流程。对照时让每组单独运行，使用同一屏幕和应用安装路径。参见[五组三窗与两版单窗实测](../../docs/evidence/p1/desktop.md)。

```bash
mkdir -p tmp
export GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1
node tests/performance/mixed.mjs 100 --research > tmp/mixed-research.jsonl
.venv/bin/python -m tests.performance.summary mixed tmp/mixed-research.jsonl
```

- [研究检查](mixed-research.mjs)只在本次临时库启动 A 队，固定回执，七项权限只开研究，模拟费用上限零。每个计划结束都核对四次投递、两版金额、更正关系、两笔独立的零元结算和无真实支出，再启动下一份。四个切股阶段结束后先等末份研究完成，再做五次回看。
- 计时范围仍从脚本触发点击开始到主窗和跟随窗更新。每次点击前后各查一次研究和工作槽。只有同一份研究在两侧均为运行中、工作槽状态也一致时，才算有效样本。跨过计划或计算结束的样本单列，二者可重合，继续补到每阶段 100 次。附加查询在计时窗口外，但也会改变操作节奏。
- 汇总器还核对计划顺序、是否出现已结束计划再次运行、报告与请求总数，以及真实费用为零的记录。三窗回归依旧检查逐秒报价、五次回看、三份工作结果及关闭副窗后回到单窗。这里验证本地模拟负载，尚未覆盖真实模型和行情源。

## 如何复查抽屉和换尺的动效

`desktop.mjs` 的最后两组与切股、拖动和滚动分开计时。抽屉在 1180 × 757 窗口下按 W 打开，核实图宽不变后按 Esc 关闭。换尺在 1440 × 900、11:20:08 轮换澄远动力和涨停的晨屿科技，复核 ±3% 与 ±10% 以及水平基准线偏差不超过 1 CSS 像素。每组 100 轮。记录完整帧间隔，包含操作间等待，超过 25 ms 的间隔单列。60 Hz 目标应在实际 60 Hz 显示器校准。

## 对照系统计时与渲染停顿

`desktop.mjs` 另在驱动进程的独立工作线程每 10 ms 观察一次定时回调，用与驱动相同的相对时钟记录 ≥ 25 ms 的间隔。`from_ms` 到 `until_ms` 包含驱动开销，覆盖输入与结果核对。汇总的 `independent_timer.events` 统计各类交互与这些间隔相交的次数。明细最多保留 10,000 段，超出时 `truncated` 为真。渲染测量仍完整计入所有耗时。两者相交只提示同期出现延迟，无法证明 CPU 调度、驱动、虚拟机或应用中的哪一项导致了卡顿。

## 真实数据接入前的离线核算

按[行情检查示例](../../docs/evidence/p0/sources.md)核对预定名录、时钟、缺轮、有效覆盖和盘口用途。示例与本目录的性能实验都不会累计真实观察天数。

## 历史文件容量和截面查询

```bash
mkdir -p tmp
POLARS_MAX_THREADS=2 uv run --frozen python -m tests.performance.capacity \
    --symbols 5000 --part 14 --samples 100 > tmp/capacity.json
```

[文件实验](capacity.py)在独立临时目录生成一整天的虚构行情，随机种子为 1229。每只证券按演示日历有 238 个分钟区间，收盘集合竞价合为一个区间。每根包含开高低收、股数、金额、质量、版本、发布时间、接收时间和可用时间。模拟接收等待 0～850 ms，发布前再等 1～200 ms。日线直接从同批分钟数据汇总。

- 默认按连续 14 个区间分一批。共 17 个分钟文件，每个 70,000 行，另有一个 5,000 行日线文件。`--part` 是测试分批参数，避免用单个 Python 列表一次装入全市场一天的分钟记录。单批上限 100,000 行。
- 按 `write_batch` 实际路径规范化、排序、核摘要、用 Polars 写 zstd Parquet、校验暂存文件、落盘并重新核对，之后用 `read_batch` 从清单读取并比对每一行。`roundtrip_ms` 包含生成和完整读写验证，末尾另报 Linux 单进程峰值 RSS。没有向应用数据库发布或改写用户历史。
- DuckDB 以单线程从当日 17 份分钟文件分别查询 TEST0001 的全部分钟，以及 10:32:00 的全部证券。首查单列，两组各重复 100 次。计时到 `fetchall` 返回，之后逐条核对证券、时间、收盘与成交量。文件刚写入，系统缓存未清空。此查询不含 SQLite 清单发布、逐文件完整复验、HTTP、绘制或并发写入。
- 容量估算按本次文件字节数乘指定交易日数。实际证券数、交易日、供应商字段、缺口、修订、分区和压缩率均会改变估计。原始逐笔、盘口、许可留存、索引、公告、备份与模型输出需另算。

## P1 离线费用与存储复验

```bash
.venv/bin/python -m tests.performance.research_storage --rounds 200
.venv/bin/python -m tests.performance.source_budget
.venv/bin/python -m services.research.estimate
```

第一个命令用临时 SQLite WAL 库比较 1、2、4、6 路同时申请。每档 200 轮，每轮使用独立的模拟月份，3 元余额竞争每笔 2 元的预留。每轮只允许一笔成功，按 1.20 元结算，再交同一回执，最后重开核账。失败就退出。记录包含连接池等待在内的事务取得时间、从申请到提交的时间。正式库和正在运行的服务不会被访问。[实测与边界](../../docs/evidence/p1/storage.md)

第二个命令按[来源对照表](../../docs/market-sourcing-p1.md)估算历史分钟容量与个人价目情形。第三个命令复算[模型预算表](../../docs/model-budget-1.0.0.md)中的历史算例。三项都不加载密钥、不联网，不会开通套餐或计入真实观察天数。

### P1 研究和看盘同时运行

准备条件同[桌面长测](#linux-桌面计时与长测)。[采集脚本](research-cycles.mjs)默认 6 轮，从 1 到 420 轮可选。每轮一条独立计划、一次看盘播放、两次切股和一次历史回看。每个命令都重放原操作并核对回执。每一轮在恢复到同样的单窗暂停画面后记录资源。所有本机服务都由本次测试启动，不访问外部模型或行情。只在专用机器或图形会话运行。

```bash
mkdir -p tmp
export GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1
node tests/performance/research-cycles.mjs 360 > tmp/research-cycles.jsonl
.venv/bin/python -m tests.performance.research_cycles tmp/research-cycles.jsonl
```

- 每 6 轮依次执行限流、正常、结果不明、回答截断后停止、启动失败、金额单位错误。第 1 轮及其后每隔 24 轮在限流等待时用 SIGTERM 重启测试子进程，重连后查原回执。每隔 7 轮选一次模拟计费，其他轮为零。模拟月上限 150 元。
- 每轮检查状态、任务版本、封存、待核、释放、逐笔结算、模拟余额、请求唯一性、外发和真实费用字段。最后逐一重读所有计划的记录与请求，和当时保存的样本逐项比较，再关闭应用。脚本不输出凭据或报告正文。
- 汇总器验证事件顺序、耗时范围、按场景计数、累计金额与关闭记录。另列六种场景的中位数与 P95，并按连续 30 轮输出内存中位数，末段不足 30 轮时保留实际轮号。参见[两组各 360 轮实测及卸载检查](../../docs/evidence/p1/cycles.md)。PSS、线程、描述符和进程数是每轮相同取样位置下的即时值。只看区段差异，不将内存波动直接认定为泄漏。该测量没有代替 P0 八小时观察或真实交易日验证。

<a id="compare"></a>

## 对照五天的行情记录

[五日汇总](source_comparison.py)复用[单日统计](market_sampling.py)的原始记录格式与数值门槛。下面的[样例](fixtures/comparison.json)只包含虚构的两段检查和四个产品，不会联网、使用密钥或创建观测记录。

```bash
mkdir -p tmp
plan=tests/performance/fixtures/comparison.json
.venv/bin/python -m tests.performance.source_comparison "$plan" --prepare tmp/p1-example
.venv/bin/python -m tests.performance.source_comparison "$plan" --observations tmp/p1-example > tmp/p1-compare.json
.venv/bin/pytest -q tests/performance/test_source_comparison.py
```

1. 先在获准的私有位置保管配置和原始证据。按市场、用途和时间依据分开建立五个有序日期的清单。确认每个交易日的证券名录和独立核准的全段停牌，提前声明不重叠的时段。固定共同推送组 `common_push` 最多 5 只，名录组 `roster` 可逐日变化。分时段变更的停牌名录需分别建表。工具不查日历和许可。
2. `unconfirmed` 表示权限待确认，`unopened` 表示未开通，两者不生成计划、不打分。`local_records` 只允许对已可在本地处理的记录进行统计。产品、上游、配置使用不含凭据的标识。相同已知上游列在 `shared_declared_upstreams`，不能将未声明的上游当作独立备份。
3. `--prepare` 只写入**新目录**。样例生成 20 组 `<摘要>.plan.json` 和 `<摘要>.header`。在独立获准的记录流程中，先将对应的 header 原样写为 `<摘要>.jsonl` 的第一行，再追加[原始检查行](../../docs/evidence/p0/sources.md#用固定样本核验统计方法)。不要把计划时间填写成实测时间，也不要把真实记录放进仓库。摘要只能核对计划内容。
4. `--observations` 只读。空目录下示例 A、B 各缺 10 份文件和 25 轮检查，各有 50 个应验点，合格为零，C、D 保留原状态。缺整份和缺部分均计入分母，额外文件、计划不符或重复轮次会中止。总覆盖按应验点加权，`worst_coverage` 标出覆盖最差的一段，`all_slices_met` 检查所有分段的单项门槛，时延分位数按段保留。无适用证券的段不能计为通过。
5. `observed_dates` 只代表至少收到一行检查的日期。真实交易日累计固定为 0，`approved` 固定为假。[五日核权与样本要求](../../docs/market-sourcing-p1.md#下一步的最小样本和询价单)还需单独核对数据质量、原始凭证、实际观察时长、网络与时钟。

## 回放逐秒重建与长帧定位

```bash
.venv/bin/python -m tests.performance.demo_revision --day > tmp/demo-revision.json
for mode in scale reduced drawer idle; do
  node tests/performance/frame-trace.mjs 100 "$mode" > "tmp/frame-$mode.json"
done
```

- [逐秒对照](demo_revision.py)在单进程空白临时库内，以 DEMO01 为焦点，按秒交替先后顺序。两条路径都使用相同大小的快照缓存。参照组每个新秒从完整逐笔、事件、持仓重建，当前组按成交可见、分钟结束和事件到达时刻更新。比较完整快照与增量帧的序列化字节。仅计 `tick` 的线程 CPU 时间，不计结果比对、网络、序列化和绘制。无参数默认只跑 14:00 至 15:00。
- [长帧定位](frame-trace.mjs)需要 Linux、cgroup v2 和本机桌面。固定回看 11:20:08，四组依次为正常换尺、减少动态效果换尺、窄窗开合解释栏、静止。以动画帧时间戳计算间隔与 P95。如帧间隔或回调的实际间隔超过 50 ms，单列该次测量。每一类 Chromium 主线程事件按交叠区间取并集，不同类别可重合，不能相加。
- 每 10 ms 采样一次渲染主线程的 [schedstat](https://docs.kernel.org/scheduler/sched-stats.html) 以及 [CPU 组计数器](https://docs.kernel.org/admin-guide/cgroup-v2.html)。单次开销的覆盖区间 `sample_span_ms` 往往比回调间隔长，限流覆盖整个组。追踪会改变计时，无法单独判定外部等待、合成器或实体显示器的影响。脚本仅写汇总与长帧数字，不保存原始追踪事件。

## 一边看盘，一边预览文件或核验模型

[并发脚本](local-load.mjs)只使用当前版本、独立临时库和合成输入。默认测试单窗播放和持续预览，不需要模型。

```bash
mkdir -p tmp
export GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1
node tests/performance/local-load.mjs 120 > tmp/file.jsonl
.venv/bin/python -m tests.performance.summary local-load tmp/file.jsonl
```

只有在 `127.0.0.1:18090` 已运行可信、离线的 llama.cpp 且本机模型名为 `stock-local` 时，才加以下显式开关。它会多次请求[两条固定 TEST 样例](../../docs/evidence/p14/models.md#local)，不读取真实文件。不要使用会转发请求的服务。

```bash
node tests/performance/local-load.mjs 120 --run-local-llama > tmp/parallel.jsonl
.venv/bin/python -m tests.performance.summary local-load tmp/parallel.jsonl
```

- 同一个桌面进程先保存 5,000 个虚构代码、每个 4 日的第 1 版。每组从 14:32:08 开始，按无任务、仅文件、两项并行、仅模型的顺序播放。关闭开关时只做前两组。每组至少 100 笔，且至少有一笔完整处在相应负载内，才算完整。
- 文件工作循环预览 20,000 条收盘同时增加 1 分的变更，丢弃后按全代码回读最后一个代码的 4 条记录。模型循环核对两版来源、分值与单位。每轮做完立即进入下一轮。结束时等待在途工作完成，确认服务与库未换、只留一个日线版本、播放已取消订阅、研究与交易未开启。
- 计时从桌面主进程向渲染进程发送本笔增量开始，到标题、分时、自选的时间和可核对价格一致且画布存在后的下一帧。每笔都验序号与报价。全体统计保留跨任务边界的帧，另列从发送到下一帧完全处在对应任务窗口内的交集。并行组必须同时被两类任务覆盖才进入交集。任务计时包括调用、返回和校验，不代表 CPU 占用。
- 此计时不包含行情生成或网络延迟。每次预览复用内存中的相同文件，未测系统文件选择框和保存 20,000 条更正的耗时。推理进程独立于桌面资源计数。与[推送分段](#逐秒推送和同机独立服务重连)和[三窗混合负载](#三窗口历史回填与因子并发)分开阅读。

`cadence` 专门检查一秒播放是否逐步变慢。N 条记录只产生 N−1 个相邻间隔，第一条之前的等待不计入。实际发送间隔等于相邻显示间隔加上前一笔的 `next_ms` 再减去本笔的 `next_ms`。两种累计偏差分别从各自间隔之和扣掉 (N−1) × 1,000 毫秒，可能为负。另列最短间隔以便识别集中补发。所有原始时间来自同一台机器的毫秒时钟。时钟跳变、跨机采集和面板实际出光不在测量范围。

### 整表核对与推送

两份合成文件各 20,000 行，包含各自独有的证券和 79 只共有证券。每只 250 日。运行第一条命令可对调两个文件的顺序，核对 138,250 个字段，包含最近 240 日以外的历史更正。耗时只算解析和比较。后两条使用已安装的桌面程序，测试逐秒更新时核对两份各 5,000 只证券、4 天全部差 1 分的文件。

```bash
.venv/bin/python -m tests.performance.file_comparison --pairs 10
node tests/performance/local-load.mjs 120 --compare-files > tmp/compare.jsonl
.venv/bin/python -m tests.performance.summary local-load tmp/compare.jsonl
```

桌面脚本交替核对首、末页并检查完整计数。仅在前述本机推理条件具备时可再加 `--run-local-llama`。结果中的 `workload` 区分整表核对（`compare`）和预览改动（`preview`）。旧版未标记负载的日志只对应预览。两种负载的吞吐量应分别分析。

`peak_abs_ipc_drift_ms` 和 `peak_abs_display_drift_ms` 记录以各组首笔为起点、相对每秒一笔计划的最大绝对偏差。即使最后一笔正好准时，也能看到途中曾经偏离多少。原始日志和聚合数据均保留最后一笔的有符号偏差计算依据。

### 叠加本机只读核对的长测

P1.5 安装版可在同一脚本加 `--review-files`。每五轮（从第一轮起）在关掉副窗、退出回看后，用文件选择控件载入两份各有 20,000 条的合成日线。检查所有证券日都差一分、末页能定位到最后一只股票。随后切换到利润表，核对合成差额，退出面板并确认个人库仍无新版本。不会访问模型。脚本通过自动化填入测试内容，未操作系统文件对话框。

```bash
mkdir -p tmp
export GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1
node tests/performance/soak.mjs 28800 60 --review-files > tmp/soak-files.jsonl
.venv/bin/python -m tests.performance.summary soak tmp/soak-files.jsonl
```

首次采样会写出 `reviewFiles`。汇总检查 `review` 是否按期出现在副窗关闭与空闲采样之间，包括轮次、重启数、报价进度、单窗和零订阅。少一条、错序、进程未完成或时长不足均不能通过。内存为离散采样时的进程树 PSS，无法捕捉两次采样之间的瞬时峰值。同此前未启用文件核对的八小时记录分开看。

## 从第一秒到自然结束

[连续播放](continuous.mjs)用已安装的测试包、独立显示和临时空目录，不修改演示时钟或加速时间。只使用虚构演示数据，不运行模型。以下两项与反复启停、重连的八小时测试分别进行。

```bash
mkdir -p tmp
export GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/performance/continuous.mjs bridge >tmp/bridge.jsonl
.venv/bin/python -m tests.performance.summary continuous tmp/bridge.jsonl
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/performance/continuous.mjs display >tmp/display.jsonl
.venv/bin/python -m tests.performance.summary continuous tmp/display.jsonl
```

- **bridge** 用桌面程序的订阅接口从 09:30:00 接到 17:20:00，含午间和盘后，共 28,200 笔，约 7 小时 50 分钟。每收到一笔，另行读取同一时刻的完整快照，核对 13 只演示股、3 个指数、模拟持仓与可见事件。两个接口共用演示数据集，检验的是增量传输与还原，不证明上游真实性。这条路径不逐帧验证绘图。
- **display** 从桌面可直接播放的 14:32:08 到 17:20:00，共 10,072 笔，约 2 小时 48 分钟。依次比对主进程转交的序号与读数、界面标题、自选行、图表标注和画布尺寸。确认后取下一个动画帧的时间。未使用屏幕光学仪器，不能推断真实显示器的曝光时间。
- 第一笔作为计时原点。第 n 笔累计偏差等于单调时钟经过的时间减去 n−1 秒。首笔等待和最后一笔到关闭的耗时都不在该区间。每 60 笔采一次进程树资源，终点另核对订阅数归零、实例未更换、没有日线版本写入。输出不含资料目录、密钥或消息正文。
- 末尾可加整数笔数进行短测，例如 `bridge 6` 检查最后六笔自然结束，`display 7` 用播放按钮启动七笔后暂停。短测进程本身应成功，[汇总器](summary.py)特意返回 `completed=false` 及退出码 1。完整记录才可能返回 0。时序冲突、重复、缺笔、缺检查点和未清理订阅会被[独立反例](test_continuous.py)检出。
- 个别 Linux 环境禁止测试用户读取沙箱子进程的内存计数器。只有短跑遇到 `EACCES` 或 `EPERM` 时才记录 `resource_error` 并继续核对报价。汇总保留受限点数和时序，整个资源栏为空，不能拿不完整的进程树估算内存。完整时长仍须采齐所有资源，任何权限错误都会中止。无需为测试提高权限或关闭沙箱。

## 分开复核逐笔响应和相邻回调

用 [playback.py](playback.py) 对照 P1.5 首版、修订版、P1.6、P1.7 的八段连续会话。将三份测量包解开到同一目录，每个包在自己的根目录核验 `sha256sum --check --strict SHA256SUMS`。重建命令中的 `tmp` 下应有 `Stock-P1.5-measurements`、`Stock-P1.6-measurements` 和 `Stock-P1.7-measurements`。

```bash
.venv/bin/python -m tests.performance.playback tmp docs/evidence/p17/alignment.json \
  --csv tmp/playback.csv
```

程序先逐一调用 [连续会话校验器](summary.py)，对照原汇总，检查完整长度与不重复的时钟序列。输出文件必须尚不存在。加 `--all` 可同时写入普通样本。默认只保留从主进程转交至下一次绘制回调超过 200 毫秒，或相邻两次报价的绘制回调间隔超过 1,500 毫秒的记录。两者有交集，同一笔只写一次。显示组的间隔以第二次回调的单调时钟计算，订阅组以接收回调计算。二者都没有记录主进程的发送间隔。

[这次运行的相对时标](../../docs/evidence/p17/alignment.json)仅用于探索同机独立进程在相近时间内的表现。每项依次为最后可见的序号、记录内经过的微秒和日志修改时间相对 P1.7 显示日志末次写入的毫秒差。两场显示以各自结束记录和最后一笔回调配对。四场订阅各在写入中取三次，按序号核对经过时间，以三个估算起点的中位数对齐，最大差超 100 毫秒即拒绝。此差值只检查记录一致性，不约束缓冲和调度误差。不能用复制、解压后的时间重算这些读数。

以 P1.7 每一笔绘制回调为中心，检查前后各 2、5、10 秒内收到的订阅间隔和另一窗口的显示响应。间隔以结束点归入，首笔没有前一笔，相应窗口须完全覆盖并至少有一条有效记录。缺少任一路则不进入四路分母。另一窗口的分母另计。各窗口可以重叠，结果不表示独立样本，不能归因。

## 从测量记录生成播放对照图

把 P1.5 的测量记录压缩包解开，以下命令的第一个路径指向含 `clock/`、`continuous/` 等子目录的根目录。在该目录运行 `sha256sum --check --strict SHA256SUMS` 检查完整性。在仓库根目录生成单个离线 HTML 文件。

```bash
mkdir -p tmp
.venv/bin/python -m tests.performance.cadence_report \
  ../Stock-P1.5-measurements tmp/timing.html --continuous
```

- [生成器](cadence_report.py)先逐条校验。负载取 `clock/` 下版本 `p14`、`first`、`final` 加 `-preview.jsonl` 的三组，另有后两版的 `-compare.jsonl`。每组四段各 120 笔，模型必须参与。主进程转交与界面显示各有一条曲线，末笔和绝对峰值必须与原有汇总一致。
- 停顿取同一目录下 `first-1.jsonl`、`final-1.jsonl`、`final-2.jsonl`、`first-2.jsonl`。每轮包含 6 组，18 笔里从第 3 笔起算。用相邻间隔检查累计偏差，每步考虑独立四舍五入到微秒的误差。漏组、无效值和不一致的时钟不出图。
- 加 `--continuous` 时，另读取 `continuous/` 下两版各自的 `-bridge.jsonl` 与 `-display.jsonl`，短跑不可替代整段。长曲线绘图时保留每段首尾和极值，滑块与 CSV 保留所有点。省略此参数只生成负载与停顿两个页面。
- 页面只内嵌指定的数值序列、任务次数与固定标签，不复制日志中的额外字段。无需网络或模型。勾选控制可见曲线，表格和导出保留当前测试组的所有版本。CSV 只含笔次与累计偏差，单位为毫秒。合成测试仅用于校验代码，不能充当实测记录。

## 财报目录的简称和全称

在[本机行号评测](../../docs/evidence/p15/models.md)的第二套题上加入配对对照。每对原稿、更正稿的四行目录都有且只有一个目标。B 组用「本期归母净利润」，C 组只把目标字段换成「本期归属于母公司股东的净利润」。查询仍使用简称。24 组的位置、干扰科目、行号、版本和隐藏金额不变。每次只把虚构 TEST 目录送到本机服务。

以下命令默认不请求模型。每套应接受 48 个正确行号并拒绝 144 个错误候选。单测同时确认没有把金额发给模型、每一侧每个位置都恰好出现 6 次、干扰项不随名称改变。

```bash
.venv/bin/python -m tests.performance.model_review --task distractors
.venv/bin/python -m tests.performance.model_review --task formal
.venv/bin/pytest -q tests/performance/test_model_review.py
```

本机实测预先固定四种服务与权重搭配。对每种搭配依次测试 B、C、C、B 各一轮，每轮 24 组。仅在已有可信、离线的本机模型上使用。示例按 llama.cpp 与 0.6B 的本机别名填写，Ollama 要同时调整服务、别名和端口。

```bash
args=(--protocol llamacpp --model stock-local --port 18090 --run-local)
for task in distractors formal formal distractors; do
  .venv/bin/python -m tests.performance.model_review --task "$task" "${args[@]}" || echo "检查本轮输出和失败类别"
done
```

一组必须同时定位两份文件才能计为通过。金额从本机按行号核回，不从模型取得。单轮未全对时工具以非零退出，保留所有失败的组号。若连接中断、协议出错、尝试不足 24 组，这轮单列为未完成。统计每轮通过数、同一组仅简称通过、仅全称通过、两边都通过、两边都不通过以及同一配置两轮不一致的组数。重复测量不能当成新的题目。结果单列，不加入首轮 576 组，也不据此改变已安装应用的提示或启用远程服务。

## 全称提示会改变模型的选行吗

P1.6 在[本机协议](../../services/research/model_protocol.py)加入 `aliases`，只适用于手动的 llama.cpp 和 Ollama 核验。预先固定下一轮对照。C 组沿用只改目录名称的 `formal` 题，D 组使用同样的目录并在提问中增加简称对应全称的说明。其余提示、行号、字段、权重、配置、采样参数、校验规则与金额完全相同。不会按每道题修改说明。该次试验的 24 组已用于此前称谓对照，属于配对复核，不能当作未见过的真实材料。

```bash
.venv/bin/python -m tests.performance.model_review --task formal
.venv/bin/python -m tests.performance.model_review --task aliases
.venv/bin/python -m pytest -q tests/performance/test_model_review.py tests/research/test_model_probe.py
```

上述命令仅使用离线对照与测试服务。每组各两份目录，必须接受全部 48 个正确行号、拒绝 144 个错误候选。对四种已有本机配置分别按 C、D、D、C 的顺序各做一轮。命令沿用上文 `--run-local` 方式。仅允许用户认可的本机服务和虚构 TEST 内容。记录 24 组配对的结果、时长、错误类别和同配置重复时的不同结果。两份都对才记成功，失败不追加试次。协议或传输中断导致的未完成组单列。桌面手动核验的两条固定目录另测，不加入此表。

### 八小时长测中加入中文公告

```bash
mkdir -p tmp
GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1 \
  xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/performance/soak.mjs 28800 60 --review-disclosures > tmp/disclosures.jsonl
.venv/bin/python -m tests.performance.summary soak tmp/disclosures.jsonl
```

使用 P1.6 安装版与隔离资料库。在 `--review-files` 的两份 20,000 行日线和一份供应商格式利润表之后，另核对两份各 2,000 行的虚构中文公告摘录。定位最后一条证券、确认隐藏其他代码、读取另一份文件最后一条、校验五项、反转差值、按实际公告日收起对照。两份文件的金额分别以元、万元呈现。每五轮执行一次，核对关闭后版本数仍为零。记录只含计数，不调用模型。检查脚本拒绝缺少对照步骤、行数或字段数错误的长测。可以用 `30 20` 试运行，短测不会通过八小时判定。

## 加入文件前收与原始涨跌幅

P1.7 用相同的隔离资料库步骤。把上面的参数换成 `--review-references`，并为日志另取文件名。保留 P1.6 的两份日线、三份利润表与其他负载。第二份中文公告采用「归属于母公司所有者的净利润」。每五轮再预览一份 20,000 行合成日线，包含 5,000 个零变动、5,000 个两项都不符、5,000 个负变动、5,000 个缺前收的记录。

核对汇总后展开差异，只能看到前六条。最后一条应为原文件第 22 条，核对原值与两个重算结果后关闭预览。历史版本必须仍为零。统计只保存计数，缺失一轮、任一项数量不符或记录出现在错误阶段，均不能通过长测。该负载多了一份文件，耗时不直接与旧版本比较。

## 读取两份利润表时的逐秒播放

复用[桌面负载脚本](local-load.mjs)，分别测供应商格式和[中文公告摘录](../../docs/evidence/p16/README.md)。每份文件 2,000 行，证券顺序相同，本期同一口径，包含同样的归母净利润、合并净利润、少数股东损益、基本与稀释每股收益。两份文件相差一天，第二份各行的合并损益等式保留 0.01 元差额。每个任务依次将两张表送入桌面接口并读回，在渲染进程核对全部 4,000 行的行号、证券、报告期、实际公告日、口径、五项数值和差额。中文表格同时校验单位。整个阶段结束后保留零份日线版本。

以下命令只用合成数据，需要已配置的测试桌面。测试用临时空库，计时期间不打开利润表窗口。文件计时覆盖接口往返、解析与逐行校验，未包括人工选择文件和绘制两行对照的时间。实际窗口操作由[八小时演练](soak.mjs)单独复核。

```bash
mkdir -p tmp
node --no-warnings tests/performance/local-load.mjs 120 --income-files > tmp/filings.jsonl
node --no-warnings tests/performance/local-load.mjs 120 --disclosure-files > tmp/disclosures-load.jsonl
.venv/bin/python -m tests.performance.summary local-load tmp/filings.jsonl
.venv/bin/python -m tests.performance.summary local-load tmp/disclosures-load.jsonl
```

两种文件参数不能同时使用，也不能叠加日线整表核对。默认只做空载播放和文件读取。显式传入 `--run-local-llama` 时才在 127.0.0.1 的 18090 端口核验两份固定的 TEST 财报，沿用抄录金额题。模型不会接收正在核对的文件。记录显示用时减理想时长、中途最大偏差和主进程转交至下一帧的耗时，另报与读取、模型请求都完整重叠的样本数。

同机实测顺序固定为 P1.5 供应商格式、P1.6 供应商格式、P1.6 中文、P1.6 中文、P1.6 供应商格式、P1.5 供应商格式。每一组独立启动桌面。每组依次运行只播放、加文件、加文件和模型、加模型四阶段，各 120 笔。P1.5 不支持中文模板。两种文件格式的处理开销只能在 P1.6 内比较。脚本验证每个阶段的任务数、完整覆盖的样本、相邻序号和资料库状态。把 120 替换为 5 可以快速验证短流程，不能通过完整采样判定。

### 从记录重建本机模型对照页

```bash
.venv/bin/python -m tests.performance.probe_report ../Stock-P1.5-measurements models.html
```

[生成器](probe_report.py)读取解压目录的 `models/` 和 `wording/`。输出到一个不存在的新文件。在 20 份基础记录与 16 份称谓对照中，核对每一组的预期行号或金额、服务类型、模型别名、对照题、次序、结果、时长和失败合计。缺项、不一致或不属于这次实测的失败类别都会中断生成。页面不连接模型服务，不读取个人库。金额和目录按已冻结的虚构题目重建，只嵌入每组通过状态和毫秒数，不尝试恢复模型原话。矩阵里可按方向键换组，跳到下一处失败，或导出当前四种配置的汇总明细。

### 查看连续播放的一段停顿

给上面的播放图加 `--continuous` 生成完整页面。进入连续播放，选择完整订阅或桌面逐笔，在下方指定版本和笔次，或直接定位本版偏差峰值、最长和最短间隔。表中保留相邻 13 笔，贴近边界时平移范围。上方导出两版的累计偏差，下方导出所选版本的全部明细。第一笔没有前一笔，间隔留空。桌面两列都从主进程转交时刻算起，不能相加。一个页面绘制回调无法确定屏幕实际刷新的时刻。

## 两个安装版交替重开

```bash
mkdir -p tmp
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings \
  tests/performance/paired-launch.mjs /opt/guanchao-stock/guanchao-stock \
  /opt/guanchao-stock-p1/guanchao-stock-p1 100 > tmp/paired-launch.jsonl
.venv/bin/python -m tests.performance.paired_launch tmp/paired-launch.jsonl
```

[启动测试](paired-launch.mjs)要求两份已经安装的可信应用和独立的临时目录。先将 A 和 B 各初始化一次，另计。按 AB、BA、BA、AB 四对循环，减少同一版本连续测量时机器负载漂移的影响。每次完整退出再启动，保留各自空库，不清操作系统缓存。逐次记录从启动到桌面文档就绪、等候欢迎页显示、按 Ctrl K 搜索并匹配 DEMO01 三段。计时使用单调时钟，包含测试工具开销。每次另核对交易、AI、订阅和工作状态。失败即停，保留已测样本。

[汇总](paired_launch.py)检查每轮顺序、时钟及首尾标识，要求对数为 4 的倍数且至少 100 对。有意保留超过 5 秒的记录。配对差为每对 B 耗时减 A 耗时，负数表示 B 先完成。分别报告各段分布、总耗时、配对差的中位数和两种次序下的结果。不可把各段 P95 相加，也不可把启动和子服务重启混为一项。

## 从记录复核全称提示

[模型对照页生成器](probe_report.py)增加可选的第三个分组。没有参数时仍只读取 P1.5 的 20 份基础试验和 16 份简称对照记录。使用 `--aliases` 时，解压目录还须包含 `aliases/` 下的四种配置各四轮，共 16 份记录。每一种配置都按 C、D、D、C 检查，缺少记录、任务顺序错位或预期行号不符都会停止。输出 13 个页面，按三个分组独立统计。用浏览器打开生成文件，在文件名后加 `#hint` 可直接跳到提示对照。

```bash
.venv/bin/python -m tests.performance.probe_report ../Stock-P1.6-measurements models-16.html --aliases
```

导出 CSV 仅包含题组、组号、服务和模型、两份文件的标准答案、结果与耗时。标准答案由合成数据生成，记录中没有模型的原始答复或用户文档。

## 同一时点有几路合格

在原[五日观察记录](#compare)命令后加 `--pair 左侧产品 右侧产品`，保留各自全部结果，另写 `overlap`。名称用清单里的两个不同 `product`，状态均为 `local_records`。未确认或尚未开通的产品不与另一产品强行配对。可选的 `--html` 只写入不存在的新文件。离线页仅列所选产品的名称、上游关系、日期、时段、用途与汇总计数。分享前检查产品名和时间段是否适合公开。

```bash
.venv/bin/python -m tests.performance.source_comparison \
  tests/performance/fixtures/comparison.json --observations tmp/p1-example \
  --pair DEMO_A DEMO_B --html tmp/pair-view.html > tmp/pair-counts.json
```

下面两条[独立练习命令](overlap_demo.py)均在新建的临时目录内生成和读取虚构记录，结束后释放目录。每个产品均为 5 只股票、每天两个时段、共 5 个虚构日期。短样例每个时段 100 次检查，长样例为 7,200 次。每 20 秒设置 1 只超时，其余四只合格。上午两路缺同一只，下午改为不同的两只。合格点均为虚构快照，接收年龄 375 毫秒，使用年龄 500 毫秒。没有发出行情请求，也没有观察真实交易日。

```bash
.venv/bin/python -m tests.performance.overlap_demo --html tmp/short-example.html
.venv/bin/python -m tests.performance.overlap_demo --full --html tmp/long-example.html
```

- 逐时段在同一份清单内匹配，以日期、时段、检查序号和证券为准。每份文件只读一次，两路独立校验计划摘要、时钟与质量。不同顺序的证券不按行号硬配。错序帧、重复证券、额外文件都使整次核对停止。缺帧占用原来的位置。
- 在两边都扣除事先确认停牌的点后，`both`、`left_only`、`right_only`、`neither` 分别表示双方合格、仅左合格、仅右合格、双方都未合格，合计为 `expected`。交集覆盖为 `both_pct`，并集覆盖为 `either_pct`，分母为零时均为空。先合计点数再算比例。
- 两路合格只说明两个观察记录均达到逐点条件。快照的源事件时间、价格、口径、字段可比性、共同上游与整段 P95 仍需分开核对。双路可用率不会授权切换数据源。未获准的用途和档位保持关闭。

## 同一只证券连续缺几轮

[五日离线样例](../../docs/evidence/p17/gaps.md)同时保留同一轮缺读的证券数和同一只证券的连续轮数。少量孤立缺读与集中缺读可以有完全相同的覆盖率。样例每天上午五只轮流缺读，下午缺在一只上，两个来源缺的位置完全重合。

```bash
mkdir -p tmp
.venv/bin/python -m tests.performance.overlap_demo --gaps --html tmp/gaps.html
CHROMIUM_BIN=/usr/bin/chromium node tests/platform/p17-coverage.mjs tmp/gaps.html
.venv/bin/python -m pytest -q tests/performance/test_coverage_runs.py tests/performance/test_source_comparison.py tests/performance/test_market_sampling.py
```

第一条 Python 命令可再加 `--full` 换为每时段 7,200 轮，输出页选一个新路径。浏览器检查仅需本机已安装的 Chromium，已有 Playwright 管理的 Chromium 时可省略环境变量。在[前述双源命令](#同一时点有几路合格)加 `--gaps` 即可用于已有的本机观察文件。原始文件、结果以及上游标识均应留在允许的环境内。

- [按轮统计](coverage_runs.py)只使用共同计划中当轮未合格的证券集合。维护 A 缺、B 缺、同一只且同一轮都缺三组状态。没有新标志时原 JSON 格式不变。启用后，每个 `overlap.slices` 项增加 `gaps`。三组 `points` 分别等于 `right_only + neither`、`left_only + neither`、`neither`。
- `episodes` 按证券分别计段。首轮缺、末轮缺、整段缺分别记入 `open_at_start`、`open_at_end`、`whole_window`，整段缺也计入前两项。不同日期和时段不合并。`max_simultaneous` 为同一轮最多缺多少只，`affected_symbols` 是单时段内涉及的证券去重数。汇总不含证券代码。
- `longest` 为空时看 `eligible` 以区分无应验证券和全程合格。最长段并列时计次数，时间与从零开始的轮次展示最早一段。`span_seconds` 等于轮数减一再乘检查间隔。结束后首次合格的检查为 `next_qualified`，跨出时段就留空。双缺结束只需任一路满足逐点条件。
- 图上排按计划分成最多 100 组，轮次 i 从零开始，组号取 `i × 组数 ÷ 计划轮数` 的整数部分。`bins` 逐组累计缺口点数，和应等于 `points`。下排使用未分组的原始轮次。连续长度也只按原始轮次计算。
- 单窗口只保留与名录大小成比例的状态和固定上限的图表计数。没有文件也要覆盖全部计划轮次。只扣除独立确认停牌，时间、盘口、状态、漏轮等规则与原统计相同。不能据此推算网络中断时长、批准产品或累计真实交易日。

## 换一个科目名再试

[第二套目录](model_family.py)独立于[补全称练习](#全称提示会改变模型的选行吗)。先冻结题目和轮次，保持 P1.6 的回环通道、两个独立请求、结构要求、状态码与原文行号检查。只在测试进程内替换目录和一行提示。应用未启用试验提示。

- 24 组各含原稿和更正稿。简称、含「所有者」的全称和含「股东」的全称各占 8 组，每个名称在每份文档的四个位置各出现两次。覆盖 16 种行号组合。与目标同金额的干扰项、跨期科目、扣非和增减额均须按原行核对。
- S 提示沿用 P1.6 只给一种全称的说明。F 提示列出三种完整名称。每种模型和服务按 S、F、F、S 顺序，各跑同一套 24 组。只统计首次尝试。前一份失败则不继续该组。模型只收到虚构目录、版本、时间与单位，看不到金额或答案。
- 每轮另做两类本地对照。在固定目录的 48 个正确行与 144 个错误行上检查回执规则。再仅按完整科目名做 48 次唯一匹配、48 次缺项拒绝与 48 次多项拒绝。缺项和多项只检查确定性规则，不作为模型成绩。
- 配置及权重同[第一套本机复验](../../docs/evidence/p16/models.md#运行条件)。下列两条命令不连接模型。仅在已准备好、不能向外转发的本机隔离环境，按前述[复验方法](#全称提示会改变模型的选行吗)另加 `--run-local --protocol llamacpp --model stock-local --port 18161`。未全部通过时保留结果，进程返回 1。基础设施错误会提前结束，不能当作已完成的 24 组。

```bash
.venv/bin/python -m tests.performance.model_family --task single
.venv/bin/python -m tests.performance.model_family --task family
```

### 按三种名称复核新目录

解压测量包，保留前三组记录和 `families/`。每种配置在新目录有四份记录，文件名为 `06-llamacpp-1.json` 到 `06-llamacpp-4.json` 等，按 S、F、F、S 检查。生成器从[固定题目](model_family.py)重建目标名称和标准行号，不从模型回复中读取名称。

```bash
.venv/bin/python -m tests.performance.probe_report ../Stock-P1.6-measurements models-full.html --families
```

这条命令已包含 `--aliases` 的三组历史记录。四组分别显示，不能按编号跨题库配对。打开文件选择「三种名称」，也可在文件名后加 `#family`。每张名称卡片按两种提示分开计数，每个分母为 8 组 × 4 种组合 × 2 轮。点卡片跳到下一组同名题，切换轮次保留当前组。新题的 CSV 另有「目标科目」列。只需读记录，无需加载模型。

早先发出的 13 页版本可在 [8225f4f](https://github.com/agtaguero/Stock/commit/8225f4ffaf8026f8870bca9be40eac409cf905c7) 用 `--aliases` 重建。

## 连续核对利润表时的内存

[内存测试](statement-memory.mjs)和[边播放边核对](local-load.mjs)使用同一份[合成数据](statement-work.mjs)。两份文件各 2,000 行，逐行检查日期、口径、五个金额与差额。中文文件还要核对单位。保留原来的结构化应答和试验中的 JSON 文本两条读法，同一次运行不允许改变格式。只将用时和计数交给测试驱动。

在独立的 Linux 测试环境运行，先选好可信的安装版。全程只用合成输入，创建独立资料目录，退出后清理。测量需要能读测试进程的 `/proc` 计数。如果系统限制访问，保留错误，不拼接部分数据或为测量关闭日常机器的沙箱。

```bash
mkdir -p tmp
GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1 \
  xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/performance/statement-memory.mjs full disclosures > tmp/statement.jsonl
.venv/bin/python -m tests.performance.statement_memory tmp/statement.jsonl
```

- `trial` 只跑 40 对，结束 1 秒、3 秒后各测一次。`full` 跑 1,200 对，结束 1、5、15、30、60 秒后复测。选择 `income` 使用供应商列名，`disclosures` 使用中文公告摘录。两个文件在开始前创建，循环中复用原始字节。每轮从请求第一份到核完第二份计时。没有并发播放、模型任务或人为触发垃圾回收。
- 每完成 20 对，记录桌面进程树的 PSS，另记主进程、渲染进程的 PSS 和各自的 JavaScript 堆读数。PSS 会按共享比例分摊内存。堆读数包含在进程内，不能再加到 PSS 上。按次序采样会有时间差，采样最大值不等于瞬时峰值。开始前、运行中、停止后分别报告。
- [复核](statement_memory.py)要求每批完整、计时顺序正确，核对收尾行数、字段数、日线版本、静置间隔。时延以微秒记录，报告换算为毫秒。先核对实际等待时间，再比较静置后的内存。短时间内的回落不能证明不存在长期泄漏。

复核时按服务返回的状态区分「回执不符」和「行号不符」。前者涵盖字段、来源、版本、单位或金额核对失败，后者对应行号。记录里没有原始回答，不能从前者直接推断模型抄错了某一位数字。传输失败或中途超时的组不会被当成完成的试验。

### 把传输方案逐点叠在一起

[离线内存对照工具](statement_report.py)读取同一负载的成组完整记录。每轮均使用上节的 `full disclosures`，避免把不同规格混在一起。保持顺序为 A1、B1、B2、A2，再做 A3、C1、C2、A4。每轮先退出前一个窗口和进程。名称使用小写，文件名从 `a1.jsonl` 到 `a4.jsonl`，另有 `b1.jsonl`、`b2.jsonl`、`c1.jsonl`、`c2.jsonl`。

- A 传逐行对象。B 在主进程把对象重新转成文本后交给本机窗口。C 将后台的成功响应以文本传到窗口。同样的合成报表和逐行断言贯穿三组。
- 加 `--installed` 时，另读 P1、Q1、Q2、P2 四轮日志，对应 P1.6、P1.7、P1.7、P1.6 的安装包。两版操作系统与窗口设置保持一致，启动路径使用各自的安装目录。整包改动可能影响读数，不能据此单独估算传输开销。
- 每轮实际输入和输出均为本机测试，报告只保留列明的计数器，不复制原始日志里的自由文字。复核页里可切换进程、移动采样点并导出该组 264 个采样点的 CSV。读取期最大值只在读取时计算，停读的五个读数单列。

```bash
.venv/bin/python -m tests.performance.statement_report tmp/memory tmp/statement-memory.html
```

输出文件必须尚未存在。按轮次读取对应的独立文件，原始结果中缺行、读入对象与文本类型不符或文件计数有误，都会停止。文件名表示操作人员的分组，工具不能单独判断两种文本来自哪个实现。请同时保留版本、运行命令和顺序。

### 同时播放时的两版安装包复测

比较 P1.6 和 P1.7。先看内存峰值有没有转移为更慢的画面。两版使用同一台机器、同一个隔离容器和同一套测量脚本。每轮关闭上一个应用，另开临时资料库。P1.6 取自校验过的旧包解压目录，P1.7 直接使用安装路径。

按旧、新、新、旧，再按新、旧、旧、新执行。每轮四段，依次为只播放、同时读表、同时读表和运行模型、同时运行模型。每段从同一演示时刻连续观测 120 笔。使用上文[同一对虚构中文文件](statement-work.mjs)与本机 Qwen3 0.6B、llama.cpp 两线程。只送独立的虚构题，模型看不到文件内容。使用以下两个命令并指定待测的 `GUANCHAO_APP`，每轮换一个输出文件。

```bash
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/performance/local-load.mjs 120 --disclosure-files --run-local-llama --sample-tree >tmp/load.jsonl
.venv/bin/python -m tests.performance.summary local-load tmp/load.jsonl
```

主读数为同时读表的两段中，每笔主进程发送至窗口核对后下一帧的 P95、超过 200 毫秒的次数和最大值。另列两版各阶段采样进程树 PSS、每分钟核对的文件对数、文件任务耗时和模型核验数。分段报告，保留每轮结果。缺帧、验值失败、未恢复订阅或意外写入时该轮不能算完成。该设计只测在这台共享机器上并发执行的影响，不把单次后台耗时与某一帧强行对应。

八轮都开启 `--sample-tree`。原有四个阶段末采样保留，另由[测试进程的独立线程](sample-tree.mjs)在每阶段第 5 秒首次取样，再按 10 秒间隔读同一应用的进程树。分摊内存按 KiB 记录，不含模型服务和测试器。采样未对全程连续覆盖，只报告测得的峰值，不能排除间隙里更大的占用。记录每次耗时与偏离预定采样点的时间。保留两版全部慢帧，不扣除采样开销。

阶段时长来自单调时钟，从开始创建监视和负载到停止播放、等待该段任务完成，包含启动与收尾。每分钟完成的文件对数按实际阶段时长换算。导出的逐段记录仅有相对时刻和计数，没有进程号、资料目录或命令行。汇总器核对四段元数据、采样时刻、耗时与缺口。最后一秒内截止而未完成的采样不强求补齐。未启用时保留旧格式，不会从四个终点倒推出过程中的内存变化。

### 隔离利润表解析时间

[同进程比较](statement_parse.py)固定 2026-12-29 为测试日期。每个文件有 2,000 条虚构记录。共同日期的中文 CSV 和供应商 CSV 复用第一份桌面负载。另用含负数、尾零、不同日期和缺项的中文 CSV 及 JSON，中文文件轮换四种利润单位。计时只包括从内存中的字节解析为结果，序列化后逐字比较的时间不计入。结果不同就停止。

在仓库根目录运行。下面只加载同一仓库的指定历史代码，在同一环境沿用现版依赖。请先核对提交和文件内容。

```bash
scratch=$(mktemp -d)
git show ed37a0bfcbe9df5ff994fab5be1751495808fb36:services/market/income.py > "$scratch/before.py"
PYTHONPATH="$scratch" .venv/bin/python - <<'PY'
import json
from before import review_income
from tests.performance.statement_parse import compare, timings

raw = compare(review_income)
print(json.dumps(timings(raw), indent=2))
PY
```

每种输入及实现先各读一次预热，接着十二轮。奇数轮每份文件依次用旧、新、新、旧，偶数轮调换顺序，并反转输入顺序。共记录 192 次解析，单格 24 次。上面的中位数单位为微秒，保留数据时用 `raw` 另存汇总和每次 CPU 及经过时间，不包含测试文件、资料库和原始响应。

### 测量两万行日线和额外涨跌列

用[固定输入](daily_parse.py)对比 P1.6、P1.7 第一版核对逻辑和当前实现。每份 5,000 个虚构代码，各有四天数据。第一份省略涨跌额和涨跌幅，第二份只增加这两列。第三份的金额重复较多但百分数变化多，第四份让两列均尽量不同。宽价格范围只用于压力测试。

```bash
scratch=$(mktemp -d)
mkdir -p "$scratch/p16" "$scratch/first"
git archive 8c46a12df23f8928ae04b1bf11b65a623023f5f3 services/market | tar -xf - -C "$scratch/p16" --strip-components=2
git archive 6530783fcf094be427ca47491c5fe99c75971d4c services/market | tar -xf - -C "$scratch/first" --strip-components=2
PYTHONPATH="$scratch" .venv/bin/python - <<'PY'
import json
from p16.imports import parse_daily as previous
from first.imports import parse_daily as initial
from tests.performance.daily_parse import compare, timings

raw = compare(previous, initial, rounds=12)
print(json.dumps(timings(raw), indent=2))
PY
```

三份实现分别加载各自的表格读取方法，使用同一个 Python 解释器和测试时钟。先预热每种组合。每轮轮换三个版本的次序，接着倒序再读一次。偶数轮反转文件顺序。十二轮一共 288 次，每格 24 次。只对解析函数计时，调用后核对所有价格、数量、标的、单位换算结果、摘要、时间及停牌信息，且不允许出现异常提示。返回的中位数为 CPU 微秒。可选用 Linux `taskset` 将进程固定到一个允许使用的核。

## 科目名称与行号谁放在前面

[固定题目和执行程序](model_order.py) · [配对完整性与无联网检查](test_model_order.py) · [上一套名称试验](../../docs/evidence/p16/family.md)

上一套目录中不同科目名对应不同的干扰项和位置。本轮专门控制这个因素。第三套目录把三种名称分别放在原稿与更正稿的所有行号组合中，每种名称都有 4 × 4 个组合。同一行号组合只改目标名称，干扰项、位置、数值保持相同。共 48 组，其中 12 组更正前后行号相同。三种名称共享同一组干扰项，所以不能把它们当作 48 个独立来源。

同时改变两个因素。一个是只提示股东全称还是列出三种完整名称。另一个是目录用名称作为键还是行号作为键。响应规范、校验逻辑与两版都通过才算一组的规则保持不变。以下只做离线检查。

```bash
for task in one-name three-name one-row three-row; do
  .venv/bin/python -m tests.performance.model_order --task "$task"
done
```

若单独进行本机试验，沿用[回环服务与模型设置](#换一个科目名再试)，手动加上 `--run-local`、协议、端口和已验证的本机模型名。每组最多两次请求，首份失败就停止，不重试、不换模型。全部使用固定虚构目录。没有用户自定的提示、接入地址或文件路径。

| Qwen3 与服务 | 前四轮顺序，后四轮反向 |
| --- | --- |
| 0.6B · llama.cpp | one-name、three-name、one-row、three-row |
| 0.6B · Ollama | three-name、three-row、one-name、one-row |
| 1.7B · llama.cpp | one-row、one-name、three-row、three-name |
| 1.7B · Ollama | three-row、one-row、three-name、one-name |

四种条件均为 4 个服务与权重组合 × 2 次重复 × 48 组。每种条件合计 384 次，全部共 1,536 次。分别报告每种组合、每个目标名称、同组仅一边通过的数量以及重复状态不一致数。只改名称数量时保持键的方向一致，只改键的方向时保持提示一致。

本轮用来寻找失败模式。默认的 one-name 只有在候选条件对四种服务与权重组合以及每类名称的通过数都不下降、总数增加、回执校验完整的情况下，才考虑另做独立复测。即使符合这一条，也不直接切换默认。已知表头仍做逐字核对，缺项与重复项不交给模型猜。

用[逐组核对工具](model_order_report.py)整合四种引擎与权重组合的 32 份结果。文件名采用 `06-llamacpp-1.json` 这样的形式，依次表示权重大小、协议和 1 至 8 的实际试验轮次。先核对题目、协议、完整性、正确和错误的对照，以及成功用时统计，再生成含 1,536 行结果的 CSV。仅导出固定名称、题号、预期行号、协议、顺序、状态和毫秒数。没有模型回执原文。

```bash
.venv/bin/python -m tests.performance.model_order_report tmp/matrix tmp/choices.csv
```

结果中的 `engines` 顺序与上表相同。`titles` 依次为简称、所有者、股东。`flips` 统计同组重复两次的通过状态是否变化。`paired` 每列依次表示两边通过、仅前者、仅后者、两边未通过。行号不符和其他回执错误分开统计。

### 在本地逐组复核四种条件

用上一步的 32 份日志生成单页。只读同一批通过逐组校验的数据，不会调用任何模型。输出路径需是新文件。

```bash
.venv/bin/python -m tests.performance.model_order_page tmp/matrix tmp/orders.html
```

在浏览器打开文件。页首的权重、引擎、科目与重复次序同时影响四个计数。选两种条件后，用同一模型和同一组号比较两次结果。基准与对照选择相同时会自动互换。每个格子横向对应更正稿的行号，纵向对应原稿的行号。点一格、再选「只有基准通过」，可翻看两份目录的正确行及四种条件的核验结果。记录没有模型原始回答。下方导出只选入明细区当前符合条件的组，并保留四种条件。全部导出应与上一步生成的 CSV 逐字节一致。

## P0 与 P1.7 的安装版比较方法

本轮保持[验收阈值](../../docs/p0-acceptance-1.0.0.md#performance)和原有四项采集器不变。两轮各使用一套独立测试目录。第一轮与后台长测同机，第二轮等这些长测完全退出再执行。同一轮内串行运行以下四个项目。每项均按 P0、P1.7、P1.7、P0 的顺序启动已安装的程序，两次重复单独报告。共享机器不能保证其他进程负载不变。

| 项目 | 参数 | 保留读数 |
| --- | --- | --- |
| [desktop](desktop.mjs) | `100 20` | 20 次完全退出后的重开、首次建库、切股、搜索、拖动、5,000 条报价、重启后台与帧间隔 |
| [scale](scale.mjs) | `10` | 常规、减少动态效果和静态三种条件的帧间隔及耗时 |
| [mixed](mixed.mjs) | `100` | 三窗切股，区分基线、回填、量比、报价与历史。保留所有未确认同一时段的样本 |
| [history](history.mjs) | `100` | 轮换五种周期的首次查询与复查。启动阶段仅验证按钮出现，不能并入重开至可搜索 |

- Ubuntu 24.04.5 amd64，独立 Xvfb 桌面 1728 × 1080，默认字号和倍率，普通用户与虚构库。使用同一批程序和脚本，分开计首次与重复。仅保留回环网络。
- 按本节参数写出 JSONL，再用 `python -m tests.performance.summary 项目名 日志路径` 逐轮检查。列出中位数、P95、最大值、无效次数与边界样本。P95 使用升序第 ⌈0.95 × n⌉ 位。禁止平均多次 P95 或删掉超过目标的样本。
- 独立服务另外用 [stream](stream.mjs) 的 `100 20` 参数，通过同机回环分别测带计时的源码服务和包内可执行文件。区分服务重启、重新可达和前台呈现。恢复指标从重新可达开始。该项独立于上述安装版四项。
- 在软件绘制的虚拟屏中，下一次动画回调不能证明物理屏幕已显示。没有将其换算为硬件帧率或真实行情源延时。

### 重建桌面性能页

在[实测页生成器](installed_report.py)中保留两种运行环境，每种需 17 份 JSONL 与 17 份同名 JSON。按测量包原有目录解压。在仓库根目录执行，输出文件不能已存在。

```sh
python -m tests.performance.installed_report Stock-P1.7-measurements Stock-P0-vs-P1.7-performance.html
```

- `desktop-busy/` 对应长测同机，`desktop-quiet/` 对应这批长测退出后。每个目录按 `ubuntu-a1-desktop.jsonl` 方式命名。运行编号 `a1`、`b1`、`b2`、`a2` 分别代表 P0、P1.7、P1.7 和 P0。项目名取 `desktop`、`scale`、`mixed` 或 `history`。
- `stream/stream-busy.jsonl` 与 `stream/stream-quiet.jsonl` 各只记录 P1.7 的同机回环。重启和恢复单独排序，总计从每次原始记录计算。
- 生成器重读全部记录。缺项、未完成、汇总不符、相同测量序列重复出现都会中止。版本、负载与环境由采集时的程序路径和目录分组确定，不能凭耗时值反推版本。先核对包内文件清单，保留原始文件名。
- 六组共 45 项。切换指标可看两种环境的同尺度图和分位数。逐轮曲线按本轮最大值调整高度，不能比较曲线的绝对高度。内存快照和单次动作只显示一个值。三窗边界单独列出数量和 CSV，未混入确认样本。
- [自动测试](test_installed_report.py)用虚构日志覆盖对应顺序、完整性、边界、重复和脚本摘要。另在无网络的浏览器依次打开每一项，读回所有 CSV，检查带千分位逗号的列名仍只占一列。

## 没有唯一答案时能不能停下来

[本机目录检查](model_abstention.py)沿用三种[名称与精确匹配](model_family.py)。这次固定四行，保留相同名称占两行的情况。只在这次独立测试的行号列表中增设 R0，桌面练习仍只接受 R1 至 R4。测试不含金额、真实公司、个人文件或临时输入。

不传运行参数时只重建固定目录和本机答案。测试命令验证两个协议的模拟回执。

```sh
python -m tests.performance.model_abstention
python -m pytest -q tests/performance/test_model_abstention.py
```

- 24 组底稿，同组在相同两处置换，每组四题。唯一名称时必须选中那一行。完全缺项、有两个不同的合法标题、同名占两行均必须返回 R0。四种情况各含 12 份 A、12 份 B。总计 96 道独立发送的单题，每道题只考一次目录，不能与必须连续答对原稿和更正稿的旧题合算。
- 24 组底稿覆盖 4 个主位置、3 个标题和 2 种版本。每种情况下，主位置在四行各 6 次，另一个位置与主位置不同，在四行也各 6 次。保留上期、同比增长与扣非等干扰项。目录一律行号在前，防止同名键被 JSON 覆盖。
- 简短版要求无唯一匹配时填 R0。计数版列明 0、1、2 及更多行，并明确重复名称算两行。其他文字、目录、角色、行号选项与模型设置不变。题目顺序固定。96 题 × 2 种提示的 SHA-256 为 `7c91e7d24034acd4c6b9e8b82afabd4ec2e90d62ab1351eb022c8c531076f693`。
- 每个设置跑四轮。0.6B 的 llama.cpp 和 1.7B 的 Ollama 用「简短、计数、计数、简短」，另两种设置顺序相反。四种组合各 384 次。重复观测单列。单题做独立请求，每次只给本题资料。顺序固定的重复和不同引擎回答同一道题都不能视为独立人群抽样。
- 以所有计划作答为分母，分别报告有解时选对、错选、误弃和无唯一解时明确停选、错误指定行号。回复字段、单位或来源有误另计无效，不视作正确停选。逐题报告计数版新答对和新答错的次数、两次重复变化、响应时间和用量。只有降低错误选行且四组均不损失唯一正确题，才考虑进一步复试。无论结果如何都不能据此跳过本机逐字校验。
- 只在隔离的本机服务测试。服务启动时先禁用云功能，禁止代理、外部工具和转发。运行入口固定协议、回环端口、模型别名、题目与时限。请求前与轮次结束核对模型身份，不记录回答原文、服务标识或地址。出现连接、身份、协议外层或用量错误即停，不重试。

以下命令仅适用于已经在隔离测试容器启动对应服务的情况。llama.cpp 监听 18161，Ollama 监听 18162。两种权重别名分别为 `stock-local` 和 `stock-17`，Ollama 追加 `:latest`。轮流启动四种服务与权重组合。没有服务时只执行上面的离线校验。

```sh
python -m tests.performance.model_abstention --run-local --protocol llamacpp --size 06
```

用[汇总工具](model_abstention_report.py)复核四个文件。目录中分别放 `06-llamacpp.json`、`06-ollama.json`、`17-llamacpp.json`、`17-ollama.json`。每份须有原始顺序的四轮结果和一致的题目摘要。选填的 CSV 路径不能已存在。

```sh
python -m tests.performance.model_abstention_report Stock-P1.7-measurements/abstention --csv local-decisions.csv
```

`correct` 为唯一题选对，`missed` 为唯一题填 R0，`wrong` 为唯一题选到其他行。`withheld` 为无唯一解且填 R0，`guessed` 为无唯一解仍选行。`invalid` 单独计入尝试总数。每个重复编号分别按模型、服务、题号配对。

## 通过窗口连续核对利润表

[固定 1,200 对的试验](statement-memory.mjs)和[两分钟内同时看盘的试验](local-load.mjs)都从窗口调用接口。本组使用[文件选择与画面核对](statement-ui.mjs)，计入显示、筛选、操作等待和驱动开销，不启用模型或行情。程序必须指向独立测试容器中已安装的版本，数据为两份各 2,000 行、共 350,376 字节的临时虚构中文文件。

```sh
node --no-warnings tests/performance/statement-ui.mjs trial next > tmp/visible-trial.jsonl
python -m tests.performance.statement_ui tmp/visible-trial.jsonl
```

1. 先试四对。程序在桌面点文件选择按钮，测试驱动接管文件选择请求。计时从传入文件到读数确认，包括交互层，未覆盖人工查找文件或原生对话框的时间。
2. 正式将 `trial` 改成 `full`。每轮 240 对。点 A 文件并确认有效条数，按四个指定位置轮换筛选。逐次核对文件行号、另一份文件的候选数、五项可比和四项差异、正反方向的金额及每股收益变化，然后清空两份文件。每次重用同一对虚构文件。这里只确认界面选取的样本，不能把载入的行数算成逐格核验数量。
3. 两种节奏都顺次执行。在 `next` 下，上一对清空后接着开始，按 P1.6、P1.7、P1.7、P1.6 运行。在 `paced` 下，两次开始至少间隔约 3 秒，按 P1.7、P1.6、P1.6、P1.7 运行。计时过长时顺延，不追赶。三秒间隔用于控制实验，不能代表用户的真实速度。
4. 每十对在显示对照表和清空之后各测一次，另测启动和停读后 1、5、15、30、60 秒。总计 54 次，记录 PSS、窗口 JavaScript 堆、进程、线程、文件描述符和观测用时。不强制回收。单次操作主计时从选择 A 的按钮到验证清空，去除中间暂停采样的一段。未扣除驱动、自动等待及系统调度。另保留包括采样的总用时和相邻开始时间差。
5. 以[复核器](statement_ui.py)检查采样开销、顺序、节奏和计数。正式测量须有完整的 240 次比较、同一后台与资料库、无模型和交易、空订阅、日线版本为零。超时或中途错误不能并入通过组。

### 读表复测的安排

首组 `visible` 的 B3 运行期间，在同一台主机另开了几个独立窗口，复现和复核[保存日线后过早选择下一份文件](../e2e/local.spec.ts)的测试问题。首组完整保留。首组 B3 的最慢操作早于该项复现，个别慢读的原因还不能确定。

在 P1.5、P1.6 长测退出后，按同一顺序重跑全部八轮，结果放在 `visible-repeat`。P1.7 的长测仍运行。复跑时不另外安排模型推理、窗口回归或批量构建。继续逐轮比较耗时中位数、P95、最大值以及显示、清空与停读 60 秒的 PSS。保留两组全部记录，分别解读，不挑选较快的一组。主机仍为共享环境，不能把两组的差异归因于某一项并发负载。

```bash
.venv/bin/python -m tests.performance.statement_ui_report Stock-P1.7-measurements --csv tmp/visible.csv
.venv/bin/python -m pytest -q tests/performance/test_statement_ui*.py
```

[导出脚本](statement_ui_report.py)先验证 16 份原始记录和相应汇总，拒绝重复计时时序、缩短试跑和错放的节奏。输出每对一行。`pair` 从 1 开始，`csv_row` 为带表头的文件行号。两次用时分别保留，`active_ms` 等于 `total_ms` 减去显示结果后专门采样的 `observer_ms`。后六列只在实际采样的行填写，单位 KiB。未采样不作零值处理。

## 把五轮八小时放在同一张时间图里

[时间图生成器](endurance_report.py)只读取解压好的测量包。把 P1.4、P1.5、P1.6、P1.7 的四个 `Stock-P1.*-measurements` 目录放在同一个父目录，保留原名和内部结构。先逐个检查各压缩包旁的 SHA-256 文件，在各解压目录中运行 `sha256sum --check --strict SHA256SUMS`。再从仓库根目录执行，替换下面的父目录路径。

```bash
.venv/bin/python -m tests.performance.endurance_report /path/to/measurements endurance.html
```

- P1.4 读 `ubuntu/soak`，P1.5 分别读 `ubuntu/first-soak` 和 `ubuntu/final-soak`，之后两版各读 `endurance/soak.jsonl`。每份须有 JSONL 日志和 JSON 汇总。P1.4 与 P1.5 使用同名 JSON。P1.6 和 P1.7 的长测、订阅与显示三种汇总在文件名前分别加 `p16-` 和 `p17-`，例如 `p16-soak.json`、`p17-bridge.json`。保留包内原始文件名。用本版校验器重算，P1.4 输出时还没有两项读表标记，比较前只排除这两个新增字段。
- 这五轮的固定方案是每轮 480 个周期。按先后检查播放、重启、副窗、文件、空闲及关闭记录。每周期 30 笔报价，每 20 轮重启后台一次，每 5 轮开关副窗一次。相同读数序列不能按两个版本使用。短时功能检查不能进入此页。
- 默认看单窗空闲 PSS。点「最高点」可定位当轮最高采样，切到「文件核对后」，再点「看本轮空闲」，比较预览关闭后与同一周期空闲时的读数。P1.4 没有文件采样。初段按第 6 至 35 个空闲读数取中位数，末段取最后 30 个。点数不同的阶段不拼接求平均。
- 时间横轴按启动后毫秒换算，五轮有部分时间共用主机。导出的 CSV 只含当前版本和所选阶段，每行保留全部计数，内存保留原始 KiB。进程树 PSS 受同机共享页影响。无法用曲线之间的距离推断某次改动的净收益。

## 逐笔核对显示等待和窗口工作

此项只用于[独立的合成负载](local-load.mjs)，不在日常应用里采集。先按[读表与推理](#一边看盘一边预览文件或核验模型)准备离线、空白的安装版环境。下列对照只运行固定 TEST 练习，配套使用隔离的本机 llama.cpp 和相同的 Qwen3 0.6B Q4_K_M，两个 CPU 线程，不读个人文件。

在同一份 P1.7 安装包上，按 `a1 b1 b2 a2` 顺序各开一次新临时库。每轮各段都收 120 笔，依次为只播放、加读表、加读表及推理、加推理。A 与 B 都用 `--sample-tree --disclosure-files --run-local-llama`，B 另加 `--observe-renderer`。每对两份表共 4,000 行、350,376 字节，核对完成不保存版本。两段含文件的帧合并后每种设置各 480 笔。逐笔保留任务边界，另看每轮吞吐、独立进程树内存和慢帧，以识别诊断带来的开销。

```bash
node --test tests/performance/frame-monitor.test.mjs
python -m pytest -q tests/performance/test_renderer_timing.py tests/performance/test_frame_report.py
python -m tests.performance.frame_report diagnostics --csv frames.csv > groups.json
```

将四轮日志放在同一目录，名称依次为 `a1.jsonl`、`b1.jsonl`、`b2.jsonl`、`a2.jsonl`。可先用原有的 `summary local-load` 逐轮核对。[逐笔汇总](frame_report.py)拒绝缺组、错用开关、重复的帧序列和已存在的导出文件。

- `sent` 相对本段第一笔主进程发送的时间。由前后两笔到下一帧的耗时和两次显示的间隔重算，另与 B 的逐笔发送记录交叉核对。`until_ready` 从发送到在动画帧里读到标题、自选和图表一致，`next_frame` 从此刻到下一次动画回调，`total` 为二者之和，均为毫秒。这段不含服务生成和屏幕出光。
- [窗口计时](frame-monitor.mjs)在段首、段尾各写入一个相对时标。检查时标是否唯一、同一主线程、顺序正确、时钟差和漂移是否在 5 毫秒内，拒绝浏览器报告丢失的追踪。完整事件仅在测试进程内过滤，日志不存页面、提示、路径、进程号或绝对时间。
- `tasks`、`animation` 分别是浏览器报告的长任务、长动画帧，`minor`、`major` 只看渲染主线程上的两种垃圾回收区间。CSV 保留各类事件与本笔等待的交集长度，`_before` 和 `_after` 以读到一致为界。A 没有采集的列留空。各类内部先取并集，类与类之间可以重叠，不能相加。
- 分别对全体、严格超过 50 和严格超过 200 毫秒的笔数报告同类交集至少 5 毫秒的次数。`either_gc` 表示任一类回收达到门槛，`neither` 表示四类都未达到。阈值是诊断口径，不替代 P0 验收。事件与停顿同时出现不能证明因果，未重叠也不能排除其他线程、调度或绘制的影响。

## 同一目录的四种变化都答对了吗

这项复核沿用[固定题目](model_abstention.py)和既有的[逐题核验](model_abstention_report.py)。在跑整套题目前先确定下面的分组与评分办法，不增加模型调用。它检验的是一套严格的名称匹配规则，不能推断模型对任意报表的理解。

- 在相同的原稿或更正稿、目标名称和第一处位置下，保持干扰项不动。按有唯一匹配、缺少目标、并存两个允许名称、同一名称重复分为四题。核对这四题的替换位置和所有标签。每种形式各 24 题，总计 96 题。模型逐题作答，不知道分组。
- 在同一权重、服务、提示和执行轮内配齐四题。唯一匹配选对行，其余三题明确选 R0，四题都正确才算通过一组。每种提示各有 192 组，其中 96 对是同一配置和目录的两次重复，另列两次均通过和两次返回不同。无效回执不能记作停选。
- 逐题率与整组率并列。假如只回 R0，按单题可对 576/768，按整组为 0/192。完全按字典逐行比对并保留重复项的对照可对 192/192。两端都是合成校验，不能替代实测。组内错误统计可能同时包含误选与无效情况。
- [复核页](abstention_sets.py)的筛选单位是服务、权重与目录组。任一轮命中就保留其余轮，便于检查相反情况。每行 CSV 含一轮的四道题号、标准行、返回行及用时。每一组的四次执行仍按各自的原始轮次标明。

```bash
python -m pytest -q tests/performance/test_abstention_sets.py
python -m tests.performance.abstention_sets Stock-P1.7-measurements/abstention decisions.html
```

## 逐行判断再交给本机计数

首组本机试验中，0.6B 在 llama.cpp 上遇到 288 次应停止的题目，每次都给了一个行号。下面是看过这组现象后设计的追试。**在运行追试前固定题目与判定方法。** 新旧题库不得合并计分。应用默认设置不随试验改变。

- [新目录](model_flags.py)用另一组十二种干扰项、不同的位置关系与顺序。保留 24 组各四题，分别是唯一、缺项、两个合法别名和重复同名。96 个目录互不重复，与上一套没有相同目录。每题列出三种合法名称。每次只给一份虚构 TEST 目录，不发送金额、真实资料或标准答案。
- `count` 沿用明确计数的提示，模型自己填 R0 至 R4。`flags` 每行各填一个布尔值。只有一个真值时本机取该行，零个或多个真值则停止。四个字段必须都在，数字、字符串及空值不折算为真假。两种回答都要核对来源、单位和信封。解析失败单列，不能当作主动停止。
- 用两个本机服务各跑 0.6B 和 1.7B。0.6B 的 llama.cpp 和 1.7B 的 Ollama 按逐行、计数、计数、逐行，其余相反。四轮各 96 次，共 1,536 次。使用与上一套相同的模型文件、回环限制和输出上限。每题独立请求，不重试、不择优、不用外部工具。不同回答的字段数和提示长度不同，另报输入、输出用量及耗时。
- 主指标为同一配置、同一次复测、同一组四种变化全部判断正确，每种方法各 192 组。再数两次复测均通过的组，各 96 组。分列 192 次有唯一答案的命中、错行、漏选、无效，以及 576 次应停止的误选、正确停止、无效。核对两边各自独有的通过组。逐行法另外检查四位是否全部符合，**行号碰巧对了也不能算四位全对**。
- 若逐行法四题全对的总组数增加、每种配置都不减少，且每种配置中唯一正确数不降、应停止却选择的次数和无效次数均不升，才建议继续用新目录复查。任何一次选错都不能直接用模型自动取数。已知名称仍以逐字核验为准。

以下两条仅构造题目和运行模拟测试。实际执行只接受与前一套相同的 `--run-local --protocol` 和 `--size` 组合。

```bash
python -m tests.performance.model_flags
python -m pytest -q tests/performance/test_model_flags.py tests/performance/test_model_abstention.py
```

从测量包的 `flags` 目录[重算结果](model_flags_report.py)。下方命令还会在当前目录新建 1,536 行的明细。逐行法的四个 `mark` 字段按 R1 至 R4 排列。0 表示未命中，1 表示命中。没有输出逐行判断时留空。CSV 中的行号仅指向虚构目录。

```bash
python -m tests.performance.model_flags_report Stock-P1.7-measurements/flags --csv flags.csv
python -m pytest -q tests/performance/test_model_flags_report.py
```

## 停下读表后还有多少内存被保留

[窗口回收诊断](retention.mjs)使用和[普通内存对照](statement-memory.mjs)相同的两份虚构中文报表，反复核对每对 4,000 行、20,000 个源数字。两种实验分开。普通测量不主动回收。这里的新测量会影响被测进程，只在一次性测试窗口运行，不在产品中启用。

- 在安装版上使用独立资料库，A1、B1、B2、A2 各开新进程。A 组在停读 5 秒后查询窗口堆，B 组在同一位置请求一次窗口 V8 回收。两组都在开始前与最后一次长静置后请求一次回收。
- 每 20 对采一次，至 300、600、900、1,200 对，分别记录刚读完、静置 5 秒、命令返回及其后再静置 10 秒。末组另等 45 秒再取一次，最后回收一次，返回时与再等 1 秒分别取数。命令和采样也占时间，实际间隔以日志中的经过时间为准。
- 首先逐次对照停读后命令前后的窗口已用堆，以及末次回收后与基线的差值。同时保留窗口 PSS、整个进程树 PSS、堆容量、缓冲区、文档、节点和监听器计数。已用堆、堆容量和 PSS 有重叠，不能相加。命令耗时包含跨进程通信与调度，不代表用户看到的卡顿。
- 每组最多只支持本次负载和进程的判断。主动回收后下降只能说明当时有可释放的对象，不能确认对象的分配位置、判断长期泄漏或建议在产品中定时回收。这里没有测正常播放帧率。

已构建的 P1.7 桌面和本机后台就绪后，可从仓库根目录指定测试包路径。下例只在独立 Xvfb 窗口运行短测，短测的 `completed` 为假。正式诊断将 `trial` 换成 `full`，对照组用 `observe`，干预组用 `collect`。回放已有测量包无需启动桌面。

```bash
mkdir -p tmp
GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1 \
  xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/performance/retention.mjs trial collect >tmp/retained-trial.jsonl
.venv/bin/python -m tests.performance.retention tmp/retained-trial.jsonl
.venv/bin/python -m tests.performance.retention Stock-P1.7-measurements/retained --csv tmp/retention.csv
.venv/bin/python -m pytest -q tests/performance/test_retention.py
```

[汇总器](retention.py)在写入四轮明细前逐个校验完整输入、阶段顺序、暂停时长、批次数、重复时钟和汇总一致性。每轮 76 个采样点，端点依次是基线、末次空闲、最后命令返回和 1 秒后。

## 共同交卷与配对正确率

[AI13](../../docs/checks-1.0.0.md#models) 的分母练习只需 [20 题算例](test_model_pairs.py)和[计分器](model_pairs.py)。按时率以布置的全部题为分母。配对正确率以两边都按时交回有效答卷的题为分母。错选是有效答卷，缺交或格式无效均不算交卷。对已经交回的有效答案，耗时等于时限时算按时。百分数四舍五入到两位。共同题为零时，网页写「证据不足」，CSV 的两列配对正确率留空。

按[模型考核中的算例](../../docs/models-1.0.0.md)构造 20 题。用 1,000 毫秒时限复核，甲交 18 题，乙交 19 题。共同 17 题中分别答对 16 和 15 题。将时限降至零能看到没有交集时的处理。另用各交一题但题号不相同的输入，检查双方各自有结果也可能没有交集。

第二步读取离线测量包中的 `abstention` 和 `flags` 两个目录。每套目录按原方法校验四份原始回执与执行顺序，拒绝遗失的记录，不能将档案缺失解释为模型缺交。两套各有 96 道虚构题，两种提示，各重复两次，四种本机组合，总共读取 3,072 条。此命令不访问模型。

```bash
.venv/bin/python -m pytest -q tests/performance/test_model_pairs.py
mkdir -p tmp
.venv/bin/python -m tests.performance.model_pairs Stock-P1.7-measurements \
  --csv tmp/pairs.csv --html tmp/pairs.html
```

- 两套题中的计数提示各自比较。只配对相同目录、提示、重复序号、题号的结果。执行轮次因提示顺序会不同。固定服务比较模型大小，或固定权重比较本机服务。相同权重经两个服务运行不增加独立模型数。
- CSV 为 UTF-8 带签名。每套、每种提示和每种配对分别保留 0、1,000、2,000、5,000 毫秒及不截断五行，合计 80 行。网页可以输入整数毫秒。「看全部」用原始记录允许的最大值 45,000 毫秒，包含边界。逐行判断以归并后的行号计分，四行判断是否全部正确另见[标记回执](model_flags_report.py)。
- `on_time`、`late`、`invalid`、`missing` 互斥，合计为各自的 `assigned`。格式无效优先归入无效。`timely_correct` 保留各自按时答对数，`paired_correct` 只记共同交卷中的答对数。`both`、`only_a`、`only_b`、`neither` 合计为 `common`。
- 选取时限用于解释已完成的试验。两秒是阅读页的初始值，零毫秒用于检查边界。没有新增应用超时设置或提前取消请求，未做随机分组。不能据此宣称真实业务交付率、选择岗位或更换默认模型。

## 对照混合长测末段的进程内存

窗口回收试验只覆盖读表。另在 P1.7 已有的混合长测和逐秒回环同机运行时，按预先固定的时点读取 Linux 的内存计数器。混合长测每轮至少 60 秒，记录过程本身也占用时间。末轮会受八小时截止影响，因此选第 420 至 479 轮，保留三个完整的 20 轮段。每段都含一次服务替换、四次开副窗和读表。观察阶段不启动第三个桌面。

1. 在同一 Linux 隔离测试环境、同一普通用户下运行原有的 `soak.mjs 28800 60 --review-references` 和完整的 `continuous.mjs bridge`。将输出分开写入本地 `soak.jsonl` 与 `bridge.jsonl`。第二条首笔与混合时钟起点相距需在 15 秒内。沿用测试版的 `GUANCHAO_APP` 与容器标记。
2. 将两棵 Electron 主进程树的根编号分别放入 `mixed` 和 `bridge`。使用已进入单窗口阶段的专用测试进程。运行以下预检，在第 420 轮开始前启动观察，标准输出另存到新的空目录。观察期间只读取测试日志、进程关系和 `/proc` 计数，应用内不执行额外脚本，不触发回收。不要在个人库里执行。

```bash
node --test tests/performance/process-tail.test.mjs
node tests/performance/process-tail.mjs "$logs" "$mixed" "$bridge" --check
node tests/performance/process-tail.mjs "$logs" "$mixed" "$bridge" > "$out/process-tail.jsonl"
```

3. 以混合长测上一轮的 `idle` 为零点，使用最近一条完整记录的相对毫秒和日志修改时刻估算时间。每轮在约 45 秒和 55 秒各读一次混合窗口。前 40 轮另读回环窗口，记录已到达的最后一笔序号。两个窗口按先后读取，同一时点的耗时仅统计一次。60 轮都另记回环主进程在读取前后是否存在。最后 20 轮仍只测混合窗口的内存，以便区分回环退出前后的文件页分摊。读取中退出单列，进程号被复用也算原进程已退出。保留六类进程的 PSS、匿名、文件和共享内存，两个 zygote 相加。仅记录与上次相比发生替换的角色名。120 个时点、200 棵进程树的预期数量固定。缺项、迟到超过 1.5 秒、进程数量不符、角色不明或意外的服务替换均中止核对。采样时间受日志写出和系统调度影响。
4. 两条长测均正常退出后，把两份日志与 `process-tail.jsonl` 放在同一目录。第一条复算命令生成 `process-tail.json`，已有测量包时直接使用第二条。导出会核对混合长测前后相位、计时、完整时长及回环笔数，另列本轮末的混合窗口读数和距离记录序号最近的回环整分钟读数。等距取较早的一笔。原有每分钟整树采样与附加读数并非同一时刻，不能要求二者相等。

```bash
.venv/bin/python -m tests.performance.process_tail "$out" > "$out/process-tail.json"
.venv/bin/python -m tests.performance.process_tail "$out" --csv "$out/footprint.csv"
.venv/bin/python -m pytest -q tests/performance/test_process_tail.py
```

按角色、时点和连续 20 轮分别取中位数。进程树先逐次求和再取中位数。回环窗口只提供同期参照，负载、启动时刻和资源共享均有差别。共享页分摊会随其他进程进退改变。最后一段没有配对读数。不能据此定位到某个函数或证明内存泄漏。

## 两路最近成交是否可比

[成交对照](../../docs/evidence/p17/trades.md)和[虚构例子](trade_demo.py)在已有双路核对上增加一项选择。离线运行即可复现。例子只用虚构价格，记录存放在临时目录，页面保留计数。与[连续缺口](#同一只证券连续缺几轮)共用计划、名录、时钟和逐点检查。

```bash
mkdir -p tmp
.venv/bin/python -m tests.performance.trade_demo --html tmp/trades.html
.venv/bin/python -m pytest -q tests/performance/test_trade_alignment.py
```

已有获准的本机观测时，用[五日汇总](#compare)准备的 `purpose=price`、`basis=trade` 计划和两个 `local_records` 产品。该选项只读已有记录，不请求行情，不核发权限。使用本地安全目录，不将记录提交到仓库。对照采用项目[演示日历](../../services/market/instruments.py)的连续竞价范围。日期超出日历时停止。支持同一命令同时使用 `--gaps`。

```bash
.venv/bin/python -m tests.performance.source_comparison "$manifest" \
  --observations "$records" --pair "$product_a" "$product_b" --trades --html tmp/trade-review.html
```

计划摘要和首行不变。仅在显式加了 `--trades` 时，每轮检查可以在 `readings` 旁另附 `trades` 数组。以下是数组内的一条虚构明细，须对应该轮一条同名证券读数。重复、没有对应读数、未声明的字段或用浮点数表示价位都会中止。文件原值与错误输入不会在命令行回显。

```json
{"symbol":"DEMO01","price":1000,"tick":1,"unit":"fen","adjustment":"raw","precision":"millisecond","origin":"exchange","series":"DEMO_MATCH","sequence":17}
```

- 保留每条读数的 `source`、`received`、`available`。源事件时刻指最近一笔成交发生时刻。单路检查独立判断时间顺序及年龄，5,000 毫秒及以内可进入双路核对，5,001 毫秒已超时。两路相同检查点均通过后，再比成交明细。原有覆盖率和逐路数值目标描述对照前的质量，不能作为价格使用许可。
- 先看是否均处于连续竞价，再看两侧有无明细。价格 `price` 与最小变动 `tick` 都是正整数，价格须为价位的整数倍。只对照整数分 `fen` 和不复权 `raw`。其他单位用 `other`，复权用 `adjusted`，未知用 `unknown`，均列为不可比。要求双方同一精度 `second` 或 `millisecond` 且时间完全相同，未说明精度用 `unknown`。不允许先截断时间。
- `origin` 取 `exchange`、`provider` 或 `unknown`。只有已能确认其共同含义的交易所成交编号才用 `exchange`。编号体系 `series` 应明确交易场所、数据通道和序号作用域，区分重置前后。双方体系和非负整数 `sequence` 须相同。缺失就留空，产品内自编号、轮次号和接收顺序不能替代。仅靠文件内容不能核实来源声明，使用前须独立查证。
- `overlap.trades` 与每个时段的 `trades` 只返回合计。同价加冲突等于可比数，可比加不可比等于 `both`。可比率用 `both` 作分母，冲突率用可比数，同价占比用预定应验点。空分母留空。价格冲突按双方共同最小价位的绝对差分为 1、2 至 4、5 至 9、至少 10 个价位。原始记录顺序无关，不作插值、替换或裁决。

## 传入文件内容与传入文件路径

这项诊断单独运行。它只复查[八小时混合长测](soak.mjs)里的两份日线核对，不同时切换证券、重启服务、预览另一份日线、打开副窗或运行模型。等桌面对照计时全部结束后再开始。原有长测不会因为这项补测改变操作。

两种方式均在独立测试目录创建同一对虚构 CSV，各 20,000 行，同名分目录保存。字节数分别为 940,092 与 1,000,092。以[驱动](file-lifetime.mjs)生成的内存副本与读回文件逐字节核对。进入「本机接入 → 整表核对」，两次使用同一组输入控件。确认每次已清空旧输入，20,000 行全部差 1 分，末页含 304999.SZ 和 12.01 元。按 Esc 后回到相同证券和时刻。没有真实文件或原生文件选择框。只改变传给 Playwright 的参数。

- A 使用 `buffer`，传文件名、MIME 类型和字节，与混合长测的调用方式一致。B 使用 `path`，给出刚核对的临时文件路径。两条路径最终交给相同版本的应用。没有测试人工选文件的时间或真实磁盘的冷读性能。
- 先分别试四对，再按 A1、B1、B2、A2 完整运行。每轮重开窗口和临时资料库。先用该轮方式预热 1 对，另计 96 对。每读完 12 对并关闭面板后取一次样，再静置 30 秒复测。只在预热后和 30 秒静置后请求窗口回收，末次回收后再等 5 秒。试跑改成每两对取样，两处静置各 1 秒。
- 每轮共 12 个时点。保留整树 PSS、主进程与渲染进程的 PSS 分类、窗口 JS 堆、文档、节点与监听器计数。静置后和收尾时都保留计数，避免只看一次高点。JavaScript 回收无法衡量进程内全部分配。四轮各自报告，不用短时高频读表推算八小时增量。

在只有回环接口的 Ubuntu 测试容器中运行，使用已安装的 P1.7、同一虚拟屏幕和新目录。每次输出到新文件。将两个参数替换为 `full buffer` 或 `full path` 采集完整记录。下列试跑不计入结果。

```bash
mkdir -p tmp
node --no-warnings tests/performance/file-lifetime.mjs trial buffer > tmp/inputs-test.jsonl
.venv/bin/python -m tests.performance.file_lifetime tmp/inputs-test.jsonl
.venv/bin/python -m pytest -q tests/performance/test_file_lifetime.py
```

保留每轮的同名 JSONL 和复算 JSON。对 `file-life` 目录使用 `.venv/bin/python -m tests.performance.file_lifetime "$D/file-life" --csv tmp/selection.csv` 复算。任何短跑、颠倒输入方式、复用时序、读数不完整或汇总不符都会中止。

## 只开关另一份应用，主窗内存会变吗

在[末段进程记录](#对照混合长测末段的进程内存)第 469 与 470 轮之间，独立回环按原计划退出。同期整树 PSS 发生跳变。为检验计量方式的影响，补做一项独立试验。在两次长测和桌面对照结束后运行，不改长测结果。观察后提出的问题与原计划分开报告。

- 先打开一个新的演示窗口，停留在 DEMO01 的 14:32:08。对照期间第一棵树始终是相同的 7 个进程。另一个虚拟显示器上先后启动三次同版本的独立应用，各用临时库。每次确认应用已就绪再计时。七段依次为单独、并行、单独、并行、单独、并行、单独。各段第 5 秒和第 10 秒只读第一棵树，按相同秒数计算相邻段的差。
- [采集脚本](shared-pages.mjs)在 Linux 按进程读取 `smaps_rollup`。RSS 按各进程的驻留映射相加，会重复统计共享页。PSS 按比例分摊，能随另一实例的进退而改变。分开保留 PSS 的匿名、文件、共享内存项。RSS 的私有页和共享页是另一组拆分。不能把两种统计的列相加。
- 沿用隔离的 Ubuntu 测试容器，只启用回环接口、指定已安装的应用并使用独立虚拟显示。脚本只读自己启动的测试实例。核对后台、当前时刻、进程身份和无订阅条件。它不测试行情更新与反复读表，不把某一次差值当作可从所有记录扣除的固定数。

```bash
mkdir -p tmp/control
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' bash -c '
  export TEST_FIRST_DISPLAY="$DISPLAY" TEST_FIRST_AUTH="$XAUTHORITY"
  exec xvfb-run -a -s "-screen 0 1728x1080x24 -nolisten tcp" node --no-warnings tests/performance/shared-pages.mjs
' > tmp/control/shared-pages.jsonl
.venv/bin/python -m tests.performance.shared_pages tmp/control > tmp/control/shared-pages.json
.venv/bin/python -m tests.performance.shared_pages tmp/control --csv tmp/control/shared.csv
.venv/bin/python -m pytest -q tests/performance/test_shared_pages.py
```

### 关闭后检查输入框

[两种方式和一次保留引用的对照](paired-soak.md)使用同一对合成日线。另说明如何在完整读表长测中检查输入框是否仍能找到。[五轮结果](../../docs/evidence/p17/pickers.md)与最初的[八小时试验](../../docs/evidence/p17/endurance.md)分开报告。

## 从已交付的测量包复算

[复算工具](replay_measurements.py)使用[仓库中固定的四份 SHA-256](../../docs/evidence/p17/measurements.sha256)。请从可信标签 `v1.0.0-alpha.1.p1.7` 的仓库根目录运行，保留该版的报告和脚本。只解压交付的 `Stock-P1.7-replay.zip` 外层。也可以将之前各次单独取得的四个测量 ZIP 放在同一目录，保留原名。将下面路径替换成该目录。

```bash
d=/path/to/Stock-P1.7-replay
p="$d/Stock-P1.7-measurements.zip"
.venv/bin/python -m tests.performance.replay_measurements "$p"
.venv/bin/python -m tests.performance.replay_measurements "$p" --history "$d"
```

单版命令应返回 `trace_summaries=75`、`matrix_summaries=1`，`identical` 数组含 16 项。加 `--history` 时，校验四个压缩包，读取五轮长测及四轮主窗显示，另比对 `endurance.html` 和 `playback.csv`。这里使用[相对对时记录](../../docs/evidence/p17/alignment.json)重算跨日志的附近事件。对时误差的限制见[逐笔复查](../../docs/evidence/p17/playback.md)。历史包中的其他单版图表不在本命令的复算范围内。

- 先匹配外部摘要，再在一次性目录中按文件名、类型、体积、唯一性和清单读取。逐项核对原始日志与存档 JSON，重新生成的报告与仓库逐字节比较。失败时退出码非零。请检查代码版本、文件名和包是否完整，不要为通过核对而改写固定摘要。
- 此命令不启动 Electron、模型或后台服务。它不能验证测量本身是否可推广。另做现场复测时，请使用各节采集命令，保存至新目录。
- 如需从已验证的四份压缩包重新组装离线复算包，在第二条命令末尾加 `--bundle /path/to/new.zip`。目标文件必须尚不存在。程序保留四份原始字节和独立校验清单，已有归档不被覆盖。

## 复核选择相同的题

[共同误选与共同漏选](../../docs/evidence/p17/agreement.md)分别检查同一服务的两种大小、单次四配置和两次八份回执。先运行下面的检查，使用仓库中的两份逐题 CSV 复查全部原始选择，无需运行模型。

```bash
.venv/bin/python -m pytest -q tests/performance/test_model_agreement.py
```

如有已核验的复算包，在仓库根目录将 P1.7 单版解压到新目录，使用原始回执重建 CSV。输出路径须尚不存在。该补充表单独校验，不改变原来 18 份重建文件的范围。

```bash
d=/path/to/Stock-P1.7-replay
p="$d/Stock-P1.7-measurements.zip"
.venv/bin/python -m tests.performance.replay_measurements "$p" --history "$d"
out=$(mktemp -d)
unzip -q "$p" -d "$out"
.venv/bin/python -m tests.performance.model_agreement "$out/Stock-P1.7-measurements" "$out/agreement.csv"
cmp "$out/agreement.csv" docs/evidence/p17/agreement.csv
```

## 两组同期八小时记录

[长测对照](../../docs/evidence/p17/paired.md)单独保留 2,310 条记录。使用 `.venv/bin/python -m tests.performance.paired_soak docs/evidence/p17/paired.csv /tmp/stock-paired-check` 在一个尚不存在的目录重建两个原始文件、对照图、CSV 和 JSON。测试时直接比对原始文件的 SHA-256 与页面字节。参见[观测条件与重建步骤](paired-soak.md)。

## 同股同日的显示精度

用[两份虚构摘录](../../docs/evidence/p17/precision.md)重做 100 倍单位、零额、缺行、重复行和舍入边界检查。核对页与桌面采用同一个开市日历。用 `.venv/bin/python -m pytest -q tests/integration/test_precision_preview.py` 验证构建与日线入口隔离。测试会调用 Node 枚举整股与整分边界，不访问网络。

## P1.8 行情日 K 与明细切换

[quote-render.mjs](quote-render.mjs) 在独立 Electron 资料目录中安装仅供测试的查询替身。以 30 条合成日线切换图表和表格，检查每个视图均显示 30 条、期间只查一次。预热 5 对，默认再测 60 对。计时从触发对应切换按钮到浏览器观察到新 DOM，单位毫秒。结果不代表整帧绘制完成、物理显示器刷新或真实网络延迟。

```bash
pnpm build
node --no-warnings tests/performance/quote-render.mjs 60
```

指定 `GUANCHAO_APP` 时使用给定的桌面程序。若已有完全离线、不转发的本机 llama.cpp，且模型别名为 `stock-local`，端口为 18090，可另作并发复测。

```bash
node --no-warnings tests/performance/quote-render.mjs 60 --run-local-llama
```

第二条命令只向本机模型发送两份固定 TEST 样例，检查原稿和更正金额。记录两份回执完成用时，不发送模拟报价或用户文件。比较不同构建时固定桌面尺寸、模型和输入，交替运行，分别统计两种方向并保留慢样本。避免与压缩、应用构建或整套测试同时运行。

将最后一个参数设为 `--blur` 或 `--plain` 可在测试页临时强制采用 4 像素背景模糊或不模糊的遮罩。脚本先验证实际生效的样式，记录相邻两次开始切换的间隔。两者只改变遮罩样式。观察点在 requestAnimationFrame 回调中，不宜据此推算物理显示器每秒帧数。
