# 分段工具调用 · 收齐参数后是否可以复算

[Ubuntu 24.04 截图检查](https://github.com/agtaguero/Stock/actions/runs/53056722656/job/164291693673)在[桌面](tool-stream-desk.png)与[窄窗](tool-stream-small.png)展示固定的两轮回执。滚动到复核说明后，顶栏与操作记录仍可使用。该批次 22.04 复测缺少五分钟 CSV 表头，已[补齐并在两个系统上通过](https://github.com/agtaguero/Stock/actions/runs/53059843102)。

在「投研演练 → 云端通道 → 流式回执」选「分段工具调用」。先对比「参数收完后断流」与「中断后补回执」，然后切到「两次回执都重复」。更换服务时保留同一情景。切回正文可继续查看[原有的聊天流和中断恢复](recovery.md)。

本机读固定样例，模拟云端模型提出一次只读工具申请，再用本机独立复算的数值续问。无客户端、密钥、账户、网络发送、付费、自动下单或本机模型后备。通道名表示对照的协议，模型、身份、用量和全部输入均为虚构。不能据此认定真实账户有权调用工具、订阅包含 API 或真实回执可直接接通。

## 什么条件下能执行

仅在首轮完整、确认为原申请、核过用量且执行前再次通过权限检查后，才可复算固定的 B-SIX/v1 六例。不能执行自由文本、切到其他工具或读入个人持仓。工具申请与后续结论各自只核一次，终态之后继续出现事件或连接中断也按不完整处理。

- 参考 [OpenAI 函数调用示例](https://developers.openai.com/api/docs/guides/function-calling/)。按顺序核对调用项、参数增量、参数结束和工具项结束。合成试验另要求出现整份回答的完成事件，所有内容一致，并核对输入、输出与合计用量。
- 参考 [DeepSeek 聊天补全](https://api-docs.deepseek.com/api/create-chat-completion/)。固定为关闭思考的单选、单调用。合成回执在结束块核对用量、缓存命中与未命中合计，等到结束标记后再解释参数。
- 参考 [通义千问工具调用](https://help.aliyun.com/zh/model-studio/qwen-function-calling)和[流式输出](https://help.aliyun.com/zh/model-studio/stream)。按工具序号合并参数。合成演练单独检查空选择列表的用量块及结束标记。

这里实现的是受限样例。两种聊天流都固定合成的编号、时间戳及指纹字段，同一阶段内不允许变更。两阶段各绑定一次来源摘要。只接受一个工具和一项参数，参数不超过 1,024 字节，拒绝重复键、夹带其他字段、混入另一调用、缺失用量和不同服务拼接。工具名或样本错误但可确认用量时只记用量。撤权和断流后，迟到回执不可触发重试或继续执行。这一层的记录限于一次进程内演练，[跨进程额度预留](reservations.md)和[跨月恢复](recovery.md)分别验证。

## 结果

后续[重启核账](reconcile.md)额外引入独立计量，检查退出时仅存一份和两份已齐的不同结果。

三种协议各执行下列十二项，共 36 项。相同情景的汇总完全相同。用量单位为合成 token，待核的申请另列。下表没有把未知用量填成零。

| 情景 | 已核用量 | 待核申请 | 复算次数 | 结论 |
|---|---:|---:|---:|---|
| 参数收完后断流、混入另一个调用、缺少用量 | 待核 | 1 | 0 | 停止 |
| 中断后补回执、复算前撤权、请求其他工具、改用其他样例 | 200 | 0 | 0 | 停止 |
| 只够首轮额度 | 200 | 0 | 1 | 未续问 |
| 续问中断 | 200 | 1 | 1 | 停止 |
| 续问与复算不符 | 470 | 0 | 1 | 4.21% 与 4.20% 不符，拒绝 |
| 两次回执都重复、两轮均完成 | 470 | 0 | 1 | 4.20% 低于基准 5.00% |

### 分帧复验

| 合成回执 | 工具字节数 | 续问字节数 |
|---|---:|---:|
| OpenAI | 2,211 | 1,506 |
| DeepSeek | 1,906 | 1,461 |
| 通义千问 | 1,881 | 1,457 |

对每条长度为 N 的字节流，从 0 到 N−1 选取切点。10,422 个切点接回后均核对通过，分别只保留前缀时全部拒绝，没有提前执行本轮操作。另以每次一字节、终态之后断开、变更权限及篡改结论独立复验。该测试不声明真实网络时延、错误率或模型质量。

[协议实现](../../../services/research/p2_tool_stream.py) · [固定输入](../../../tests/performance/p2_tool_stream.py) · [逐项核对](../../../tests/research/test_p2_tool_stream.py) · [汇总](tool-stream.json) · [桌面验证](https://github.com/agtaguero/Stock/actions/runs/53055299174)

```sh
python -m tests.performance.p2_tool_stream
python -m pytest tests/research/test_p2_tool_stream.py tests/research/test_p2_subscription.py tests/research/test_p2_chat.py tests/research/test_p2_recovery.py
pnpm exec vitest run apps/desktop/renderer/pilot/toolReports.test.ts
```
