# P2 · 云端套餐路径与流式回执

2026-12-31　[模型规划](../../models-1.0.0.md#access) · [P1.9 的三种协议](../../pilot-research-p19.md) · [11 个回放结果](subscription.json)

**本轮只检查协议和本机权限。** 没有登录、申请密钥、发起真实推理、消耗套餐或调用本机模型。合成目录中的型号、用量、权限和时间点均为测试输入。程序没有网络客户端、凭据存储或可触发的交易接口，不能用这些结果判断本人账号权益。

## 为什么另做一个入口

[OpenAI 计费说明](https://help.openai.com/en/articles/8156019-how-can-i-move-my-chatgpt-subscription-to-the-api)区分 ChatGPT 订阅和 API 账单。[Sign in with ChatGPT 的套餐预览](https://developers.openai.com/siwc/token-sharing-open-source)面向符合条件的开源或本地应用。登录身份、允许使用套餐以及允许后台运行需要分别核对。不能把网页登录当成模型调用许可。

P1.9 的常规协议演练核对工具调用和结构化输出。另一个[套餐演练入口](../../../services/research/p2_subscription.py)只处理一次文本核对，按[预览限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)构造独立的合成请求。

- 输入为一条用户消息和指令。只含 B-SIX 的虚构编号、单位、毛收益、成本、净收益及基准，不引用外部对话、行情、个人资料或上一轮的回复标识。
- 对照 [HTTP 请求与模型目录说明](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)，保留可见条目的原始顺序，按选定标识匹配。未列出、版本或能力待确认、两个同名记录都拒绝。仅接受测试型号，不能把真实目录传入以打开模型调用。
- 只生成 `store=false`、`stream=true` 的请求形状。没有工具、后台请求标志、外部会话、温度或最大输出参数。HTTP 不保存历史与本机研究日志是两个不同层面的限制。
- [自托管环境](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)有独立的主机身份。演练将虚构的工作区、本机、个人虚拟机、无人值守许可和发送字段分开复核。默认不允许使用任何通道。没有本人授权和环境复核，不启动真实接入。
- DeepSeek 和千问也分别保留原有合成协议，未启用 [DeepSeek API](https://api-docs.deepseek.com/) 或[阿里云百炼](https://www.alibabacloud.com/help/en/model-studio/get-api-key)的网络连接。单个通道失效不意味着可以调用其他模型。

## 完整文本为什么仍不能直接采用

[流式读取](../../../services/research/p2_stream.py)采用受限的单条消息、单段文本合成子集。按原始字节分帧再解码 UTF-8，逐项核对顺序、消息标识和文本片段。正文结束后仍要读到最终完成事件，且终态正文须与全部增量一致。重放对照 [Responses 事件](https://developers.openai.com/api/reference/resources/responses/streaming-events)及[错误处理说明](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)。没有覆盖生产服务可能返回的全部事件、字段、工具或回复格式。遇到未知形状即停用当次结论。

| 固定样例 | 本机结果 |
| --- | --- |
| 默认、只有登录、未核准的远程主机、周额度触底、版本缺失 | 暂停，不读取合成流。短期余额和周额度分别扣除个人预留及在途占用 |
| 完成终态 | 验证一次虚构回执，合成用量 270 个 token。独立程序复算 420 对 500 个基点，研究未通过 |
| 正文已完整但最终事件丢失 | 中断，用量待核，不能采用部分回执 |
| 正文后才通知额度不足、暂时查不到额度 | 分别保留额度限制和可用性未知，不自动改用付费 API、本机模型或其他账号 |
| 完成前停止、权限恰好到期 | 只核对已返回的合成用量，不采用结论 |

试验没有发起订单或后续工具。多个条件可以分别触发拒绝。验证成本和研究证据不会改变 B 队原档或触发[提醒演练](notices-page.md)。

## 复验

另见[DeepSeek 与千问的聊天流、三条通道跨年重启与对账](recovery.md)。这些独立回放不会触发套餐替换。

```bash
.venv/bin/python -m tests.performance.p2_subscription
.venv/bin/python -m pytest -q tests/research/test_p2_subscription.py
```

[回归用例](../../../tests/research/test_p2_subscription.py)逐字节位置切分同一份回执，另测跨块中文、回车换行、重复键、错位、截断、重复终态、错误用量与篡改结果。默认演练覆盖 11 种组合。生产环境的实际目录、执行资格、可用配额和账单均未测，不据此承诺套餐可用。
