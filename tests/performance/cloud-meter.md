# 三路云端用量，哪些数字不能相加

2027-01-01 · 仅核对一份去标识的 `usage` 数字对象，先固定范围和对照。与[套餐试运行](cloud-trial.md)、[按月汇总](../../docs/evidence/p2/attempts.md)、[三路回执](cloud-http.md)分别核算。只做本机算术，真实服务调用、账号验证、消息和支出均为零。禁止以本检查推断可用套餐余额、计费档位、模型权限或研究结论。

## 分开三个入口

- [OpenAI Responses](https://developers.openai.com/api/docs/guides/prompt-caching) 用 `input_tokens` 和 `output_tokens`。输入中的 `cached_tokens` 为读，`cache_write_tokens` 为写。有 `cache_write_tokens_details` 时，30 分钟和 12 小时两个分量都要有且相加等于写入。明细不再加到写入上。只有写入总数时不推断时长。
- [DeepSeek Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/) 用 `prompt_tokens` 和 `completion_tokens`。顶层命中与未命中之和须等于输入。若另给嵌套命中数必须一致，不能相加。单列未命中，不转成已知写入。输出的推理和安全复核明细只作核对，不能再计入合计。
- [通义千问的 OpenAI 兼容 Chat Completions](https://help.aliyun.com/zh/model-studio/context-cache) 用 `prompt_tokens` 和 `completion_tokens`。若给出 `prompt_tokens_details`，分开读 `cached_tokens` 和 `cache_creation_input_tokens`。不套用 DashScope、Responses 或其他兼容接口的字段解释。没有明细不能认定没有缓存。

三路均要求总数等于输入加输出。只接受当前子集。缺少可选分量保持未知，显式零才显示零。两个数都已知时才算输入减读减写。任一分量不得大于相应总数。输出细项只标其中数，不假设各项互斥。不能将缺项补零或在接口之间自动迁移。

## 复验规则

1. 界面提供三份不同协议的合成数字、待核与冲突例。另选本人本机文件时清除样例。只接受本人有权处理的 `usage` 对象，最多 4 KiB，UTF-8 可带 BOM。每项仅限 0 至 1,000,000,000 的十进制整数（含端点，单份报告限制）。只允许本表列出的无转义 ASCII 字段。拒绝重复字段、额外字段、字符串值、空明细、指数写法、负号、小数和整份模型回复。拒绝时不回显输入或文件名。
2. 使用 Python 和 TypeScript 两份独立实现。逐项核对读取、写入、余数、时长、已含输出、未知及错误类别。覆盖合计矛盾、命中重复、上下限和跨协议。另做枚举、相邻值与顺序复验。保留反例，不以总数恰好相同抵消字段差错。
3. 复核本机文件时切通道、换文件、清空或退出，旧结果和迟到读取都不得替代新结果。测试浅色、深色大字、窄窗、键盘、清除、离线网页和两套 Ubuntu 安装版。全程不访问网络，不读取凭据，不存入日志、资料库、页面存储或导出，不把用量核对作为可调度、审批或扣费依据。
