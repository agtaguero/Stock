# 本机模型能否读准原稿和更正

2026-12-29 · [协议转换](../../../services/research/model_protocol.py) · [本机核验](../../../services/research/model_probe.py) · [协议和回环测试](../../../tests/research/test_model_probe.py) · [变动金额评测](../../../tests/performance/model_sweep.py) · [原有研究权限](../../p1-research.md)

**两套本机服务都能完成默认样例，增加难度后仍会出错。** 同一份小模型在 llama.cpp 与 Ollama 各通过 95/96 组金额抄录。四行目录换序后分别通过 22/24 和 19/24 组。已知答案的独立检查拒绝了全部错误组。业务材料中不一定存在这样的答案，不能凭这组结果让模型自动发布数据、估值或决策。

[如何操作](#local) · [逐组结果与限制](#frozen) · [旧版试验](#baseline)

**手动核验只发送两条专用的虚构样例。** 观潮不会在启动、切股、回看或后台演练时查找模型，也不会安装软件、拉取模型、登录或使用账户余额。原有研究演练继续使用固定回执。青禾制造的演示资料仅获准在本地展示与复算，核验程序没有读取这些文件，也没有读取自选股、本地行情或账户资料。

## 怎样判断读对了

两条样例中的公司名都为 TEST，报告期均为 2024 年，核对字段均为归母净利润。来源代号只在这组样例内有效。

| 来源 | 可用时点（北京时间） | 本次输入 | 回执中的单位 |
| --- | --- | ---: | --- |
| A · 原稿 | 2025-04-02 09:05:00 | 123400 | 分 |
| B · 更正 | 2025-04-03 13:05:00 | 105600 | 分 |

“抄录金额”第一次请求只给原稿，核验通过后重新核对本机模型，再单独给更正。两次请求使用相同的结构约束，来源可选 A 或 B，单位可选分或元，金额允许任意整数。约束中没有正确金额。程序将回执中的短来源代号映射到冻结的可用时点和版本，独立核对本轮事实。提前引用 B、在更正中沿用 A、错一分、改单位、写成小数或附带额外字段，均拒绝本轮结果。

“定位原文”只给出四个字段名、行号和来源信息。归母净利润与营业收入、上年同期和扣非口径分开。原稿目标位于 R2，更正位于 R4。服务按行号回查本机原值，模型从未收到任何一行金额。错行即拒绝，即使两行金额相同也不能互换。

两条均通过后才返回版本、金额、单位、输入和输出 token 数、耗时及本机模型标识。模型原文、解释、服务错误正文、目录和文件路径不会写入研究记录。单份回执最多 128 KiB，最多生成 128 个 token。默认两次请求与目录检查共用 45 秒，超时、重定向、拒答、截断、工具请求、重复标识和计量不一致都会终止该轮。没有自动重试、模型替换、报告发布、费用结算或交易操作。

## 可用范围

| 协议 | 怎样检查 | 本轮验证 |
| --- | --- | --- |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) | 观潮默认连接本机 18090 端口。要求 `/v1/models` 仅列出一个已加载的 llama.cpp 模型，别名完全一致，参数量与大小跨两次请求保持一致。通过 `/v1/chat/completions` 限定 JSON Schema | 已在隔离环境的本机服务实测 |
| [Ollama](https://docs.ollama.com/api/chat) | 默认端口 11434。要求服务[关闭云功能](https://docs.ollama.com/faq)，在 [`/api/status`](https://github.com/ollama/ollama/blob/main/server/routes.go) 确认 `cloud.disabled` 为真，在 [`/api/tags`](https://docs.ollama.com/api/tags) 核对完整模型名、GGUF 格式、大小和固定摘要。通过 `/api/chat` 使用[结构化输出](https://docs.ollama.com/capabilities/structured-outputs) | 已在无外网的容器用 Ollama v0.40.26 实测。旧服务无法确认云状态时停止 |
| [OpenAI Responses](https://developers.openai.com/api/docs/guides/structured-outputs) | `text.format` 严格结构，关闭存储。只取已完成的单条文本，拒答或未完成时停止 | 仅离线请求构造与回执校验 |
| [DeepSeek Chat](https://api-docs.deepseek.com/guides/json_mode/) | JSON Object 模式，提示内写明 JSON。即使返回正常停止，空白输出也不通过 | 仅离线请求构造与回执校验 |
| [Qwen Chat](https://www.alibabacloud.com/help/en/model-studio/qwen-structured-output) | 按支持 JSON Schema 的型号构造严格结构，逐项复核来源、单位与用量 | 仅离线请求构造与回执校验 |

本机连接地址固定为 `127.0.0.1`，不使用代理、凭据、任意 URL 或重定向。需使用自己信任的直连推理服务，本机目录和回执只能核对服务自报的信息，无法证明进程和权重的来源。云端适配器没有连接、凭据或扣费接口。协议样例无法确认个人订阅资格、云端型号可用性、外发权限或实际价格。[既有权限和预算规则](../../models-1.0.0.md#routing)继续生效。

<a id="local"></a>

## 复验环境和操作

主窗口「数据中心 → 本机接入 → 模型核验」。选协议、模型名、端口和任务，点「核验两版财报」才会发送请求。切换到模型面板、切换协议或修改输入都不发请求。如果没有已经运行且可信的本机服务，可以直接跳过。无需申请账号或输入凭证。

本次在 Linux x86-64 以 CPU 运行同一份 [Qwen3-0.6B-Q4_K_M.gguf](https://huggingface.co/unsloth/Qwen3-0.6B-GGUF/blob/main/Qwen3-0.6B-Q4_K_M.gguf)。测试副本取自[公开镜像](https://github.com/wuliao00/PriceLens/releases/tag/model-qwen3-0.6b-q4km-v1)，逐字节文件的 SHA-256 与模型页一致。安装包和仓库均不分发权重或推理服务。

| 文件 | SHA-256 |
| --- | --- |
| GGUF · 396,705,472 字节 | `ac2d97712095a558e31573f62f466a3f9d93990898b0ec79d7c974c1780d524a` |
| [llama.cpp b13801 · Ubuntu x64](https://github.com/ggml-org/llama.cpp/releases/tag/b13801) | `55a4deab44cd11f9543c1f081e48155137dcc11d4a887116a86aa85b0e85b48f` |
| [Ollama v0.40.26 · Linux amd64](https://github.com/ollama/ollama/releases/tag/v0.40.26) | `af4d3fd9162092b20626fcf1c28903d45fffe4b32a58a10343121467122a802d` |

- llama.cpp 用 `stock-local`，只监听 `127.0.0.1:18090`。参数包括 `--offline --no-webui --no-agent --no-mmproj --reasoning off --threads 2 --parallel 1 --ctx-size 2048 --no-cache-prompt`。
- Ollama 按[本机导入方式](https://docs.ollama.com/import)读取相同的 GGUF，标签为 `stock-local:latest`。容器无外网、只读根目录、4 GiB 内存上限，推理与测试客户端共享容器内的回环接口。设置 `OLLAMA_NO_CLOUD=1`、`OLLAMA_HOST=127.0.0.1:11434`、`OLLAMA_NUM_PARALLEL=1`。配置采用 2 线程和 2048 上下文。
- 两个服务都关闭推理过程输出，温度为零。固定样例的金额任务耗时分别为 1581 和 1119 ms，定位任务分别为 1352 和 1166 ms。测试环境和缓存状态不同，这些单次读数不能用来给推理引擎排名。

<a id="frozen"></a>

## 固定程序后同时检验容易和困难样本

[程序 d8ba4d0](https://github.com/agtaguero/Stock/commit/d8ba4d03987fb9f0e73057c3be5207dd20cdfcdd) 在推理前锁定两种提示和三套金额题。每组都要原稿和更正同时通过。第一条失败就终止，既不补发，也不把失败从分母去掉。下表只对通过组统计整组耗时，包含两次模型目录检查。单位为毫秒。

| 任务 | llama.cpp 通过 | 中位 / P95 | Ollama 通过 | 中位 / P95 |
| --- | ---: | ---: | ---: | ---: |
| [第一组金额](../../../tests/performance/model_sweep.py) · 种子 20261229 | 32/32 | 1723.5 / 1943 | 32/32 | 1360 / 1585 |
| [第二组金额](../../../tests/performance/model_holdout.py) · 种子 73320917 | 32/32 | 1834 / 2221 | 32/32 | 1344 / 1747 |
| [另留的新金额](../../../tests/performance/model_review.py) · 种子 435922731 | 31/32 | 1810 / 2090 | 31/32 | 1504 / 2213 |
| [四行全排列](../../../tests/performance/model_review.py) · 两版本同步置换 | 22/24 | 1338.5 / 1581 | 19/24 | 1141 / 1599 |

- **数字**。两套服务都在新金额第 1 组返回 `mismatch`。该组涉及 541,000,000,000,835 分与 541,000,000,008,350 分。检查程序拒绝结果，不猜测具体抄错哪一位。每个金额组都有精确整数对照，同时测试硬编码桌面默认值会被拒绝。
- **引用**。llama.cpp 在第 2、18 组返回 `citation`。Ollama 在第 2、7、8、23、24 组返回相同错误。独立穷举每版的四种候选行，48 个正确行均通过，144 个干扰行均拒绝。行号正确率只反映这四种中文标签的匹配。
- **开发时已经看过哪些题**。最初提示在第一组金额通过 31/32。补充位数后，两套服务第一组都达到 32/32，但第二组均只有 29/32。另取 20 组长数字开发样例，给出千分位校对文本后，分别从 9/20 升为 18/20 和 19/20。前两组金额已参与迭代，只有第三组在最终提示确定后首次推理。定位的 24 种顺序有 8 种用于比较排版，全部 24 种不作盲测宣称。
- 两套服务共用一份权重，不能视为两支独立研究队。所有推理均使用虚构数据。云端三种协议的计量、网络成功率、权限与真实模型能力仍未验证。

默认命令只执行离线对照。仅在自行运行测试服务时追加 `--protocol llamacpp --model stock-local --port 18090 --run-local`，或 `--protocol ollama --model stock-local:latest --port 11434 --run-local`。任意一组未通过，进程在输出完整结果后以非零状态退出。

```bash
.venv/bin/python -m tests.performance.model_sweep --rounds 32
.venv/bin/python -m tests.performance.model_holdout --rounds 32
.venv/bin/python -m tests.performance.model_review --task extract
.venv/bin/python -m tests.performance.model_review --task locate
```

<a id="baseline"></a>

## 能否识别写死的回答

[独立命令行评测](../../../tests/performance/model_sweep.py)在单独 Python 进程中仅替换虚构样例里的两个整数，保持提示模板、协议、核对程序和模型不变。固定种子 20261229，前 12 组覆盖相差一分、跨位、零、负数、符号反转、相近数字与长整数。最多 32 组，各组金额互不重复。应用没有导入评测脚本，也没有任意样本文本入口。

在仓库根目录、Python 3.12 开发环境中复验。下列命令无需模型权重。第一行只做金额对照，后两行包括临时回环服务和受控回执。

```bash
.venv/bin/python -m tests.performance.model_sweep --rounds 32
.venv/bin/python -m pytest -q tests/research/test_model_probe.py tests/performance/test_model_sweep.py
.venv/bin/python -m pytest -q tests/research tests/integration/test_p1_disclosures.py tests/performance/test_model_sweep.py
```

32 组对照中，64 份正确金额均通过，64 份照抄桌面默认金额的输出均被拒绝。协议和变动金额新测例 73 项通过，连同既有研究与公告检查合计 135 项通过。[受控评测](../../../tests/performance/test_model_sweep.py)还验证了读取变动金额的程序通过全部 12 组，永远返回桌面数字的程序未能通过任何一组。

若已在本机启动可信的 llama.cpp 单模型服务，使用别名 `stock-local` 并只监听 `127.0.0.1:18090`，可手动运行真实推理复验。

```bash
.venv/bin/python -m tests.performance.model_sweep --protocol llamacpp --model stock-local --port 18090 --rounds 12 --run-local
```

输出 JSON 逐组列出预设金额、状态和用时。只有两条都通过的组纳入用量及耗时汇总，P95 使用最近秩。金额、单位或来源不符时记录失败，继续测试下一组独立样例。服务拒绝、超时等其他异常立即结束。任一组未通过则退出码为 1。所有结果只用于评估结构化提取，不能推断模型的投资研究或业绩预测能力。

## 提示调整前的早期基线

在隔离环境中，本机 llama.cpp b13801 搭配 Qwen3-0.6B-Q4_K_M 完成桌面默认的两条提取，核验了 123400 和 105600 分。该次共用 1932 毫秒，服务报告输入 226、输出 58 个 token。两条提取均使用合成资料，未触发真实行情上传、云端推理、采购或账户授权。此时间含本地服务检查，单次读数不代表其他设备的响应时间。

**首轮变动金额实测**　同一模型、别名与推理程序，评测命令改用 `--rounds 32`。32 组均发起核验，31 组的两版都通过。第 8 组的预设金额为 9,100,000,008 分和 9,100,000,080 分，896 毫秒后返回 `mismatch`，按规则拒绝该组。没有重试或从分母删除。记录未保留原文，无法断言错在第几位数字、单位还是来源。

| 统计项 | 本次结果 |
| --- | ---: |
| 两版都通过的组数 | 31 / 32 |
| 通过组的整组耗时中位数 | 1,712 毫秒 |
| 通过组的整组耗时 P95 | 2,430 毫秒 |
| 通过组输入 / 输出 token | 7,206 / 1,998 |

数字较长且含连续零时仍需逐项核验。统计中的 token 只覆盖完整通过的 31 组，不能用来结算实际账单。
