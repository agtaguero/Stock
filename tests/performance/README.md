# P0 本机 HTTP 混合负载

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
export GUANCHAO_APP=/opt/guanchao-stock/guanchao-stock
node tests/performance/desktop.mjs 100 20 > tmp/desktop.jsonl
.venv/bin/python -m tests.performance.summary desktop tmp/desktop.jsonl
node tests/performance/soak.mjs 28800 60 > tmp/soak.jsonl
.venv/bin/python -m tests.performance.summary soak tmp/soak.jsonl
```

- 桌面测试先启动一次空库，再在相同资料库重启 20 次。从启动到能用 Ctrl K 找到第一条正确结果为止，包含驱动开销。未清操作系统文件缓存。
- 用户输入以 DOM 事件捕获为起点。`ready_ms` 记录第一个读数、图表名称及画布或结果行就绪的动画帧，`next_ms` 记录再下一帧。二者用于估计呈现时间范围，不能测出实体屏幕的发光时刻。切股在预热后的 4 只虚构股票间循环。`search` 是日常 13 股库，`load` 是独立的 5,000 报价负载页。
- `drag` 持续按住月亮，走过 100 个不同坐标，核对滑块数值与可读文字。`release` 单次松手，等待后台确认时点与主图时点一致。`restart_to_tick` 从终止本机子服务起，等待中断提示、自动重连和下一条正确报价，再核对库标识与实例更换。该指标包括后台启动和演示流的 1 秒周期。
- 同时记录切股、拖动、计算期间滚动的帧间隔。间隔样本含等待输入时间。可设置 `xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp'` 作为 Node 命令前缀运行虚拟 X11。脚本在测试中使用软件绘制。隔离容器的 Chromium 沙箱例外只用于自动测试。
- 长测参数是总秒数和采样间隔。默认每分钟切股并播放约 30 秒，切到两个历史时点再回到现在，每 5 轮开关副窗，每 20 轮重启测试后台。第一轮就覆盖这两项。统计主进程及其后代在 `/proc` 的 PSS、线程、文件描述符及进程数，另核对业务订阅和工作槽。计算任务采用单槽、忙时拒绝，未设置等待队列。
- 采集器只记录计数和耗时。汇总器同时检查异常、关窗记录和取样完整性。`completed_8h` 与 `completed` 表示采集有效，其余指标须回到[验收手册](../../docs/p0-acceptance-1.0.0.md#performance)逐项判读。快速试跑未达到规定样本或时长时，汇总器仍输出结果并返回非零。

## 逐秒推送和同机独立服务重连

准备同一提交的 Python 源码环境、桌面构建和 OpenSSL。桌面计时的变量与上节一致。此用例在临时目录生成只供本次运行使用的证书和随机访问凭据。使用同机回环 HTTPS 和 WSS，两端使用同一毫秒时钟。

```bash
node tests/performance/stream.mjs 100 20 > tmp/stream.jsonl
.venv/bin/python -m tests.performance.summary stream tmp/stream.jsonl
```

1. 前 100 个事件使用带计时钩子的源码服务。起点为进入真实行情回放函数的时刻，记录生成变更、主进程收到并转交、界面第一帧就绪与下一帧。逐条核对序号、股票、报价、标题、分时图和自选列表。`ipc_ms` 是变更生成后到主进程开始转交的时间，包含测试记录、序列化和传输。`render_ms` 从开始转交到界面就绪，含进程间传输。`full_detail_requests` 统计上述事件中另行获取整段历史的次数。
2. 接着关闭服务，用同一地址、资料库和凭据重启 20 次。设置 `GUANCHAO_APP` 时从第二个服务进程起使用包内原版后台。每次都要看到中断提示，并验证服务实例已更换、资料库未变、只有一个订阅、首个新序号和完整快照一致。`restart_ms` 包含关停、重启至服务报告可用的时间，`next_ms` 从报告可用至复核首个新值后的下一帧，`total_ms` 包含前两段。
3. 时钟每秒走一步。若校验期间又收到行情，用 `extra` 单列并逐条校验序号。连续性、画面内容、时间先后或样本数不符合时，不接受为完整测量。这里的端到端数据来自同机演示，不能外推到真实行情源或跨机延迟。

## 本机历史查询

```bash
mkdir -p tmp
GUANCHAO_APP=/opt/guanchao-stock/guanchao-stock node tests/performance/history.mjs 100 > tmp/history.jsonl
.venv/bin/python -m tests.performance.summary history tmp/history.jsonl
```

每轮均重启桌面和随包后台，使用同一空自选目录。对 DEMO01 在 14:32:08 的分时、五日、日、周、月分别发起首次查询和紧接着的复查，共 1,000 次。每轮轮换起始周期。分时 213 根，五日 1,165 根（前四日各 238 根），日 K 483 根，周 K 104 根，月 K 24 根。逐次核对首尾时间、报价、成交量和未完结标识。

按渲染进程同一时钟从调用开始计到桥接返回完整结果，包含 IPC 与本机 HTTP，跳过 React 已完成画面缓存。首次查询指当前进程第一次访问对应周期，其他周期可共用当日输入，系统文件缓存未清空。该组计时单独于重启时间和画布绘制。缺失或乱序的查询对、错误行数、超时、未关闭或不足 100 轮均不得作为完整报告。

## 三窗口、历史回填与因子并发

```bash
mkdir -p tmp
GUANCHAO_APP=/opt/guanchao-stock/guanchao-stock node tests/performance/mixed.mjs 100 > tmp/mixed.jsonl
.venv/bin/python -m tests.performance.summary mixed tmp/mixed.jsonl
```

- 主窗依次切换 4 只已预热的演示股，副窗跟随。第三窗锁定时间，单独打开 5,000 只合成证券的负载检查，选用 300 只临时自选。每一秒核对新序号、时钟、第一只的预期价格和列表与主标题的一致性。合成行情与演示股分属两份输入。
- 按无后台计算、回填 19,278 条分钟记录、按相同批次复算同分钟量比、计算 5,000 条报价及 5,000 条历史分别计时。工作槽有且仅有一个，三类任务依次与切股并发。前后确认忙闲状态的切股每组各 100 次，跨越边界的观测标 `unconfirmed` 并单列，仍继续补测。结果校验还包括批次摘要、成交量、量比和固定负载摘要。
- `ready_ms` 从主窗选中到股票、时钟、价格、图表和选中行首次核对一致，`next_ms` 到下一绘制回调，`follow_ms` 到跟随窗核对后的下次绘制回调。三者使用同机时钟。渲染进程在绘制回调中观察到的状态不能直接推定实际显示器出光时刻。
- 回填开始后另做五次回看与副窗缩放，检查主窗、跟随窗及锁定窗的证券和时刻。每次记录工作槽是否**仍然**忙碌。关副窗后检查恢复单窗。保存每个阶段启动、采样、结束和恢复时的资源读数，不把离散采样值当作操作系统全程峰值。

## 如何复查抽屉和换尺的动效

`desktop.mjs` 的最后两组与切股、拖动和滚动分开计时。抽屉在 1180 × 757 窗口下按 W 打开，核实图宽不变后按 Esc 关闭。换尺在 1440 × 900、11:20:08 轮换澄远动力和涨停的晨屿科技，复核 ±3% 与 ±10% 以及水平基准线偏差不超过 1 CSS 像素。每组 100 轮。记录完整帧间隔，包含操作间等待，超过 25 ms 的间隔单列。60 Hz 目标应在实际 60 Hz 显示器校准。
