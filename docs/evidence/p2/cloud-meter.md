# 同一次请求，缓存到底算了几次

[离线页](cloud-trial.html) · [三组数字](cloud-meter.json) · [事先约定和上游字段文档](../../../tests/performance/cloud-meter.md) · [14 天记录](cloud-trial.md) · [多次请求对账](attempts.md)

每次先把输入和输出相加核对总数，再拆看各自的组成。**不要再把缓存或推理加到总数上。** 本页能回答字段能否对得上。验证套餐资格、扣费和使用上限还需要云端服务的独立凭据。没有请求模型，也未发送任何资料。

## 怎样试

把 HTML 单独保存，在允许本地脚本的浏览器中打开，选「缓存用量」。桌面开发版从「投研演练 → 云端通道 → 用量月报 → 缓存用量」进入。先选择接口，再选一组合成数字。展开「查看合成字段」能逐项对照。

| 接口 | 输入怎么拆 | 输出怎么读 | 合计 |
| --- | --- | --- | ---: |
| OpenAI Responses | 8,200 − 命中 2,048 − 写入 5,120 = 普通 1,032。写入中 30 分钟 3,072 和 12 小时 2,048 已经计入 | 170，含推理 73 | 8,370 |
| DeepSeek Chat | 命中 4,096 + 未命中 1,204 = 5,300。另一处同名含义的 4,096 仅作核对。未命中不能用来推断写入 | 420，列出其中推理 173、安全复核 12，不假定细项互斥 | 5,720 |
| 千问兼容 Chat | 6,250 − 命中 2,048 − 写入 3,072 = 普通 1,130 | 125。未给推理数，显示待核 | 6,375 |

给 OpenAI 换成只记命中的样例，总数可核，但写入、普通输入和时长仍未知。换成冲突样例，两个时长合计比标注的写入少 1，整条拒用。DeepSeek 两个位置的命中差 1、千问读写之和比总输入多 1 也会被拦下。

## 本人文件

只从本人有权处理的一次回执中取出 `usage` 的**值**，只留所选接口支持的数字项。不要带 `usage` 包装、正文、提示词、账号、密钥、文件路径或额外字段。以下是千问兼容 Chat 的最小示例。两个缓存分量均未知。

```json
{"prompt_tokens":7,"completion_tokens":2,"total_tokens":9}
```

文件用 UTF-8 JSON，可带 BOM，最多 4 KiB。只接受[约定](../../../tests/performance/cloud-meter.md)的字段，值为 0 至 10 亿的十进制整数。字段名不能转义或重复。空明细、字符串、布尔、小数和指数写法都拒用。切换接口、重选、清除或离开后需重新选择文件。读取失败只报类别。应用不写入日志、资料库或页面存储。浏览器或系统本身仍可能保留文件选择历史。

## 安装与复验

[首次全量检查](https://github.com/agtaguero/Stock/actions/runs/53138152122)发现两项回归。千问流式回执中，用量总数错误被提前归作格式错误，影响原有同题复盘。已把缓存命中核对与流结束后的总数检查分开，保留原预期及逐字节基准。另测两路完整、截断及重复命中不符时的错误分类。[修正后](https://github.com/agtaguero/Stock/actions/runs/53138837784)通过 3,972 项后台测试。再按项目格式整理桌面测试的文件选择写法，断言不变。

![桌面合成样例](meter-desk.png)

[深色大字窄窗](meter-small.png) · [手机宽度离线页](meter-light-390.png) · [深色横屏](meter-dark-1366.png)。截图只用虚构资料。

[安装构建](https://github.com/agtaguero/Stock/commit/a0dca3e1f0489d26926166a99b6dd353da774aa2)在 [Ubuntu 24.04](https://github.com/agtaguero/Stock/actions/runs/53139404667/job/164553500391) 和 [Ubuntu 22.04](https://github.com/agtaguero/Stock/actions/runs/53139404667/job/164561281054) 各通过 193 项 X11 和 4 项 Wayland。22.04 另过 7 项 Mutter。两套系统均核对重复命中、缺项、无效字段、清除本人数字与深色大字。[单文件复验](https://github.com/agtaguero/Stock/actions/runs/53138151206)从本机文件直接打开，完成缓存用量的 180 项检查与 5 次迟到读取，另复验 14 天试运行的 280 项检查与 3 次迟到读取。网络请求为零。

[Python](../../../services/research/p2_meter.py) 和 [TypeScript](../../../apps/desktop/renderer/pilot/cloudMeter.ts) 分开实现读取与校验，逐份对照 [34 个预期结果](../../../tests/performance/fixtures/cloud-meter.json)，另各自用小整数枚举 26,364 组。DeepSeek 的合成流式回执在原有约束下复用数字核对，未经验证的协议字段不会借此进入业务记录。

```sh
python -m pytest -q tests/research/test_p2_meter.py tests/research/test_p2_chat.py
python -m tests.performance.cloud_meter | cmp - tests/performance/fixtures/cloud-meter.json
pnpm exec vitest run apps/desktop/renderer/pilot/cloudMeter.test.ts
node infrastructure/development/trial-page.mjs
node tests/platform/p2-trial.mjs
```

离线页的直读检查需要系统提供 Chromium 与中文字体，操作步骤见[离线页工作流](../../../.github/workflows/offline-pages.yml)。手机宽度由浏览器模拟，不能据此确认某款手机能直接打开本机 HTML。
