# 输入框回收与八小时对照

预先固定下列口径。使用 [P1.7 安装版](../../docs/evidence/p17/installed.md)，单机、两份独立临时资料库、两个独立 1728 × 1080 Xvfb 屏幕。只在断开外网的 Linux 测试容器中使用本机回环。手动打开的程序、用户文件和真实证券不参与。环境应已具备 Node 24、项目依赖及应用二进制，`GUANCHAO_APP` 指向该安装版。只在隔离测试容器中使用 `GUANCHAO_TEST_CONTAINER=1`。

## 先检查短时作用

[传入内容和路径](README.md#传入文件内容与传入文件路径)的两种路径都经 Playwright 的 `setInputFiles`。本次另设一组，在测试页内构造同样的文件。保留应用的文件输入框、读取、解析、比较、显示和关闭路径。文件名、类型、内容及两类事件一致。没有原生文件选择框。只在测试脚本使用此接口。

五轮分别使用新进程，顺序为 A1、B1、C、B2、A2。统一先用页内方式预热 1 对，再测 12 对。只跟踪每次的 A 输入框。每次关闭面板以后，弱引用可以观察输入框是否还在而不主动保留它。对照 C 在测试句柄中另保留强引用。预热后、4 对后、12 对后、释放 C 的全部强引用后各等待 350 毫秒并请求一次渲染进程回收。A、B 做相同等待与检查，强引用容器一直为空。

```bash
mkdir -p tmp/pickers
for item in a1:buffer b1:inline c:held b2:inline a2:buffer; do
  run=${item%:*}
  mode=${item#*:}
  xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
    node --no-warnings tests/performance/file-lifetime.mjs probe "$mode" \
    > "tmp/pickers/$run.jsonl" || break
done
.venv/bin/python -m tests.performance.picker_probe tmp/pickers tmp/pickers.csv
```

## 两种方式同期运行

在同一容器内同时启动 A（`buffer`）和 B（`inline`）。两边使用单独演示库，都做前收预览和公告对照，同一阶段都等待文件控件就绪。每次检查六次文件选择，只跟踪本轮第一个日线输入框。额外观察局限于这两种显式参数。省去最后一个参数，仍运行原来不带额外观察的版本。

```bash
mkdir -p tmp/picker-soak
for method in buffer inline; do
  screen=171
  if [ "$method" = inline ]; then screen=172; fi
  xvfb-run -a -n "$screen" -s '-screen 0 1728x1080x24 -nolisten tcp' \
    node --no-warnings tests/performance/soak.mjs 28800 60 --review-references "$method" \
    >"tmp/picker-soak/$method.jsonl" 2>"tmp/picker-soak/$method.err" &
  if [ "$method" = buffer ]; then first=$!; else second=$!; fi
done
wait "$first" && wait "$second"
for method in buffer inline; do
  .venv/bin/python -m tests.performance.summary soak "tmp/picker-soak/$method.jsonl" \
    > "tmp/picker-soak/$method.json"
done
```

两边已分别用 18 秒试跑同一套完整操作。短时记录不并入正式样本。正式比较要求两边均顺序完整，分别至少 28,800 秒、恰好 480 轮、每轮 30 秒播放、96 次开关副窗和文件核对、24 次本机后台重启，计数无缺项。若时钟推进与预计值不同，保留原记录并报告偏差。

- 每五轮从第 1 轮开始，在核对完成后的本轮空闲时，先取常规进程树读数，再取一次窗口计数与弱引用读数。此时仍存在但已不在页面的输入框可能尚未经历回收。直到记录八小时结束点，才额外请求一次窗口回收。最后一次读数随正常关闭回执写入。回收后是否为零不作为记录有效性的条件。
- 首先比较第 6 至 35 轮与最后 30 轮的单窗空闲 PSS 中位数，报告各自变化、每 60 轮的分组读数和两边变化的差。再将尾段前移到 445 至 474 轮，避免一份应用先退出改变另一份的末次共享页分摊。显示两边的读表次序、时间偏差和末次回收读数。
- 原有非配对长测仍单独报告。两种传入方法在数据传递与输入控件引用方面都有差别。两棵树共享文件页和主机资源，一对并行运行不能估算纯粹的对象大小，也不能代表手动导入或真实磁盘性能。

## 重建两份记录和读数页

原始两份 JSONL 均完成后，使用下列命令。只用本机 Python，不启动应用。目标目录须尚不存在。

```bash
.venv/bin/python -m tests.performance.paired_soak tmp/picker-soak tmp/observed
.venv/bin/python -m tests.performance.paired_soak tmp/observed/paired.csv tmp/replayed
cmp tmp/observed/paired.csv tmp/replayed/paired.csv
cmp tmp/observed/paired.json tmp/replayed/paired.json
cmp tmp/observed/paired.html tmp/replayed/paired.html
cmp tmp/picker-soak/buffer.jsonl tmp/replayed/buffer.jsonl
cmp tmp/picker-soak/inline.jsonl tmp/replayed/inline.jsonl
```

- 每份 1,155 条，包含启动、480 条播放中、96 条双窗、96 条核对结束、480 条空闲、计时结束和正常关闭。播放中与空闲之间累计推进至少 30 个演示秒。超出的轮次和多出的秒数在 JSON 单列。每棵树在每次取样时都检查窗口与订阅数、后台无未完成任务、资料库不变以及模型和交易开关关闭。
- CSV 列只容纳已知方式、阶段与非负整数。未观测留空，零为实际计数。启动开关、每次核对的题量、后台空闲标记固定。导出先确认这些常量、键顺序和编码都符合采集器，再用 CSV 还原每一行 JSON，要求两份原始文件的字节分别相同。异常字段和半截记录不能发布。SHA-256 用于与已保存的原件核对，不能单独证明采集环境真实。
- 每个时段分别计算 A 和 B 的单窗空闲 PSS 中位数，取差。另算每一轮 A 减 B，再取这组差的中位数，两者通常不同。末段与起始段的变化保留 KiB，展示时再按 1,024 换算 MiB。每 60 轮的统计含第 1 至 5 轮。起始观察窗从第 6 轮开始。
- 两个进程分别在应用启动后开始计时。按同轮、同阶段比较累计用时，记录 A 较小、相等、较大次数及最大绝对偏差。启动命令的时间戳不能替代窗口计时器的共同原点。没有使用差值推算绝对采样先后。
- 两边 96 次核对都按日线 A、日线 B、第一份利润表、第二份利润表、对照利润表 B、前收预览的顺序选择文件。只观察日线 A 的输入框。第 476 轮是计时范围内最后一次弱引用读数，退出前的回收另记在关闭行。回收不会重写已记录的空闲内存。
