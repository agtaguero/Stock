# P1.9 · 在同一台机器上分开核对两种选文件方式

## 预先确定的条件

目标是测量真实桌面程序在 **原生选文件** 和 **页内构造 File** 时各自的变化。对照是校验过的 P1.8 与同一份通过两版 Ubuntu 检查的 P1.9。保留每个版本和路径的独立结果。人工操作、Wayland 原生选择器、外接显示器和公网行情延迟均不在本实验范围内。

使用 AMD64 Linux、Node 24、隔离的 Xorg 虚拟屏幕和专用临时 HOME，解包发行版后指定应用的绝对路径。每次启动新的本机资料库。不要在共享显示器、个人资料库或日常使用的桌面运行。本测试使用一次性容器专用的 Electron 启动参数。发布构建另由双系统工作流以普通用户和正常沙箱检查。

- 四个独立屏幕，第一组按 P1.8 原生、P1.9 原生、P1.9 页内、P1.8 页内的顺序，启动间隔约 15 秒。同机争用和动态共享页会影响结果。复验时颠倒启动顺序与屏幕分配。每份记录独立列出，不择优合并。
- 每个程序实走八小时，480 轮，每 60 秒一轮，按原定时刻推进。忙时允许超时并在下一轮记录偏离，不能跳过任何一轮。轮内先从 DEMO01 切换到 DEMO04 再切回。播放约 30 次一秒更新，再暂停。回看同一条提醒刚到和到来之前的场景，再回到现在。第 1、21、41 等轮重启后台，1、6、11 等轮打开并关闭副窗。
- 第 1、5、9 等轮做 120 次文件核对。每次选择两份各 20,000 行日线，核对到末页，再选择三份虚构利润表和一份带涨跌额与涨跌幅的日线，共六份文件。复核 4,000 行大表、5,000 条差异、5,000 条缺前收和六条示例。每轮结束都检查未保存日线版本。
- 原生组通过 X11 向本次应用的 GTK 选择框输入合成文件路径，仅允许脚本新建的固定文件名，复核进程、焦点、可信 change 事件和字节数。使用 [native_picker.py](native_picker.py) 需安装 xwininfo、xprop、libX11、libXtst。页内组由测试页构造相同内容的 File，使用 input 和 change 事件，省去系统文件选择器。两组均不使用 setInputFiles。
- 不触发真实行情、模型、个人通知、外部账户或交易。不在日志里保存文件内容、目录名、数据库标识或凭据。

## 统计规则

1. 读取应用及子进程合计的 PSS、线程和文件描述符。播放时订阅数为 1，其他采样为 0。副窗采样应为两个窗口，其余为一个。空闲 PSS 先比较 6–35 和 451–480 轮的中位数，再将尾段移到 445–474 轮，观察其他程序先退出带来的变化。每 60 轮另报一次中位数。共享库与页面缓存可能改变归因，PSS 变化不能直接认作泄漏。
2. 只通过弱引用观察每组文件中的第一个输入框。每次读完空闲进程指标再查输入框、DOM 和 JS 堆。计时期间不请求垃圾回收。最后一次读数之后请求一次渲染进程回收并复核。未挂载但还可被观察的节点与仍然挂载的节点分开计数。
3. 分别计量两次切股、整表首次核对和末页查询。时钟都在同一渲染进程，从点击开始到第一次观察到对应结果的 requestAnimationFrame 回调。切股核对证券、标题、主图及选中项。核对文件还须复验总差异数、最终证券和价格。该间隔不含选文件，也不等于物理屏幕完成刷新。
4. 只计算同一轮连续播放时相邻且标题与页面时刻一致的绘制回调间隔。记录遗漏数，不把跳过的秒数均摊。分别列出后台重启轮和其他轮，保留超过 1.25 秒及 1.5 秒的计数和逐次位置。重启轮整轮单列，不能据此把所有间隔归因于重启。
5. 次数、中位数、P95、P99、最大值逐组报告。百分位取排序后向上取整的序位。进程退出、超时、缺窗、数据或时间不一致时停止并保留失败记录，重跑从全新临时目录开始。未完成样本不能补成八小时证明。

## 复测

预先建立各自的专用屏幕并设置 DISPLAY、XAUTHORITY、GUANCHAO_APP。屏幕需要标准布局英文键盘以及无需窗口管理器的 GTK 对话框。下列命令每个屏幕分别运行一次，页内组将 native 改为 inline。

```bash
export GUANCHAO_TEST_CONTAINER=1
export GUANCHAO_NATIVE_DISPLAY="$DISPLAY"
profile=$(mktemp -d)
HOME="$profile" node --no-warnings tests/performance/soak.mjs 28800 60 \
  --review-references native --measure-inputs > "$profile/readings.jsonl"
```

独立复测解析器时，解出旧版市场模块并交替运行两个实现。按 A、B、B、A 和 B、A、A、B 顺序轮换。四种文件各有 5,000 个虚构代码、每个代码四日，重复 12 轮。每次逐字段核对原始解析结果、警告与元数据，计时不含校验。

```bash
scratch=$(mktemp -d)
mkdir "$scratch/p18baseline"
git archive v1.0.0-alpha.1.p1.8 services/market | tar -xf - -C "$scratch/p18baseline" --strip-components=2
PYTHONPATH="$scratch" .venv/bin/python - <<'PY'
import json
from p18baseline.imports import parse_daily as previous
from tests.performance.daily_parse import compare
print(json.dumps(compare(previous, None, rounds=12), indent=2))
PY
```

## 导出与重算

将四个完整文件分别命名为 `p18-native.jsonl`、`p19-native.jsonl`、`p18-inline.jsonl`、`p19-inline.jsonl` 并放入同一批次目录。两轮分开保存。用[复核脚本](inputs_p19.py)检查程序版本、计时与累积次数，确认每个阶段字段都在白名单中。只导出通过检查的四份压缩读数和一份结果文件。SHA-256 对应解压后的无空格 JSON Lines，各行以 LF 结束。

```bash
.venv/bin/python -m tests.performance.inputs_p19 tmp/batch --export tmp/verified
.venv/bin/python -m tests.performance.inputs_p19 tmp/verified
.venv/bin/python -m pytest -q tests/performance/test_inputs_p19.py
```

汇总的 `*_us` 计时单位为微秒，`start_lag_ms` 是相对计划轮次开始时刻的偏移（毫秒）。长间隔列表每项为轮号、前一笔秒数、后一笔秒数及实际间隔微秒。缺笔列表每项为轮号和秒数。正常与重启轮各自核对。中位数按奇数中点或偶数两个中点均值计算。PSS 用 KiB 保存，换算 MiB 时除以 1024。只保留一次回收后的数字，不能由此推断业务内存全部收回。
