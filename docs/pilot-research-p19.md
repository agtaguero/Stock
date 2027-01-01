# 观潮 P1.9 · B 队复算与云端协议演练

[多次尝试](evidence/p2/attempts.md)按任务和账期分别汇总。可将两张去标识表依次交给「用量月报」复算，不保存个人表格。另在「流式回执」比较[两份凭证与重启](evidence/p2/reconcile.md)。

2026-12-31　[试点范围](team-following.md) · [模型使用边界](models-1.0.0.md) · [独立研究与实验](teams-1.0.0.md#separation)

**六例等权后，B 队毛收益 5.60%，扣除 1.40 个百分点后为 4.20%，低于同区间合成基准 5.00%。策略失败，委托为零。** 云端协议演练即使完成，也不会改变历史结论。独立的 [1,400 股延迟算例](team-following.md#delay)另有事件来源。

本页只记录离线验收。证券、时点、成交量、价格、费用、授权、模型标识与回执均为虚构输入。演练不读取账户、环境密钥、用户资料或第三方行情，不启动本机模型，不连接外部模型、券商或通知服务。云端生产资格和账单尚未验证。

## 从代码复算

在仓库根目录使用已安装依赖的 Python 3.12 环境运行。调用只接受通道与场景两个枚举，省略时分别取 `openai` 和 `normal`。

```bash
.venv/bin/python - <<'PY'
from packages.contracts.pilot_research import PilotResearch
from services.research.pilot import run_pilot

report = PilotResearch.model_validate(run_pilot("qwen", "duplicate"))
print(report.cloud.status, report.cloud.requests, report.cloud.duplicateReceipts)
print(report.study.grossBp, report.study.costBp, report.study.netBp,
      report.study.benchmarkBp, report.study.excessBp, report.study.orderCount)
print(report.isolation.holdoutReads, report.isolation.reuseBlocked)
PY
```

预期三行分别为 `completed 2 2`、`560 140 420 500 -80 0` 和 `1 True`。可将场景改为 `timeout`，观察一次在途占用和不变的历史结果。

[入口](../services/research/pilot.py)返回 [PilotResearch 契约](../packages/contracts/pilot_research.py)。`cloud` 记录选定通道此次演练，`study` 记录 B 队历史，`teams` 与 `isolation` 记录团队封存和隔离检查。每次读取从同一个固定起点重放。切换演练通道不会改派历史经理。

## 三条云端路径

[协议转换](../services/research/pilot_protocol.py)只实现固定样例所需的非流式子集。首轮申请内置只读工具 `recheck_costs`，参数只有 `sample=B-SIX/v1`。返回值由本地程序重算，续问只组装样例号、单位、毛收益、成本、净收益和基准。最终回执中的样本、基点单位、净值变化、相对基准差和通过与否必须逐项相符。

| 模拟通道 | 首次回执与续问如何对应 | 结构化返回 |
| --- | --- | --- |
| `openai` | 按 [Responses 工具调用](https://developers.openai.com/api/docs/guides/function-calling/)用 `call_id` 关联 `function_call_output` | [结构化输出](https://developers.openai.com/api/docs/guides/structured-outputs)的 `text.format`，使用严格 JSON Schema |
| `deepseek` | 按 [Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/)用 `tool_call_id` 关联工具消息 | [JSON 模式](https://api-docs.deepseek.com/guides/json_mode/)加本地字段校验 |
| `qwen` | 采用[千问工具调用](https://www.alibabacloud.com/help/en/model-studio/qwen-function-calling)的 Chat 消息格式 | 非思考模式下的[结构化输出](https://www.alibabacloud.com/help/en/model-studio/qwen-structured-output)，使用 `response_format.json_schema` |

只识别合成版本 `<provider>-synthetic-b1`。每个请求独立核对回执编号、版本、角色、结束状态及 token 分项和总量。出现截断、并列输出、额外指令、重复 JSON 键、越权工具、单位或数字不符时停止采纳。无任意代码执行、网址、密钥、文件或自由提示词入口。

[额度和授权演练](../services/research/pilot_cloud.py)从短期 8 次中保护个人 3 次、在途 1 次，从当周 12 次中保护个人 8 次、在途 1 次。取两者较小值，初始可用 3 次。每一轮占用 1 次。首轮用量 160 + 40，续问 220 + 50，均为合成 token。演练中的请求数与工具数分别统计，各通道的真实外发和支出恒为零。

| 场景 | 状态 | 请求 / 工具 | 已核 token | 剩余 | 结果 |
| --- | --- | ---: | ---: | ---: | --- |
| `normal` | completed | 2 / 1 | 470 | 1 | 回执与重算一致 |
| `no_key` | paused | 0 / 0 | 0 | 3 | 缺少模拟凭据，不尝试登录 |
| `quota` | paused | 0 / 0 | 0 | 0 | 周额度已到保护线 |
| `tool_denied` | paused | 1 / 0 | 200 | 2 | 拒绝写入账本的请求 |
| `stopped` | stopped | 1 / 0 | 200 | 2 | 发送后停止，迟到回执只核账 |
| `revoked` | revoked | 0 / 0 | 0 | 3 | 预留后撤权，释放未发送占用 |
| `duplicate` | completed | 2 / 1 | 470 | 1 | 两份重复回执均跳过 |
| `timeout` | pending | 1 / 0 | 0 | 2 | 一次待核，未确认 token，不自动重发 |

预留、登记请求、执行工具和采纳结论分别复查授权版本、模型、停止状态及资料用途。续问和采纳还检查派生字段。相同阶段重试只能使用同一份请求，冲突回执阻断后续使用。此处幂等范围为一次内存演练，真实通道的并发预算、跨日对账和故障恢复仍须经独立调度系统验证。

## 六个合成观察区间

[跨年四表复核](evidence/p2/year-review.md)另用两个年度、四个匿名标的和两个预登记规则，计算三段价格变化。本人历史表仅作事后复算。该实验与下方六例和原留出登记相互独立。

[登记和原始输入](../services/quant/pilot_study.py)采用 `B-SIX/v1`，程序为 `volume-5d/equal-events/1`。假设于模拟时钟 2025-12-31 16:20 登记，有效至 2026-12-28 16:20。冻结股票池为 TEST01、TEST02、TEST03，各两例。六例必须齐全、区间不重叠，扣费后严格超过基准才算通过。登记参数、成本、五日量序列、时点与所有价格组成固定快照 `df8ba5f04603604ba4c201dd58aef2bbe1988b30cdb342f23b8592aadd2bff24`。

时区为上海。信号日 15:00 公布、15:00:02 收到、15:00:05 可用，15:20 才比较当日成交量与前五日均量。成交量达到两倍时观察下一交易日开盘至第五个交易日收盘。筛选函数只能取得信号日及更早资料。价格为整数分，采用一致的未复权口径，假设无公司行为。各区间独立计量，未模拟成交队列、可卖数量或账户净值。

| 样本 | 标的 | 信号日 | 次日开盘至第五日收盘 | 毛收益 bp | 基准 bp |
| --- | --- | --- | --- | ---: | ---: |
| S01 | TEST01 | 02-26 | 02-27 至 03-05 | 900 | 580 |
| S02 | TEST02 | 04-20 | 04-21 至 04-27 | 120 | 440 |
| S03 | TEST03 | 06-08 | 06-09 至 06-15 | −320 | −100 |
| S04 | TEST01 | 08-10 | 08-11 至 08-17 | 1,110 | 780 |
| S05 | TEST02 | 10-12 | 10-13 至 10-19 | 620 | 500 |
| S06 | TEST03 | 12-07 | 12-08 至 12-14 | 930 | 800 |

B 按逐例价格差算有理数收益并等权平均。D 另取所有起点价格与 10,000 的最小公倍数为每例本金，按整数份额重算终值和费用。两者共享固定事实、交易日历和输入校验，收益算法独立。每例按初始本金扣滑点 80、佣金 30、印花税 30 基点。这些参数仅用于算例。成本取 0、59、60、80、140、200 基点时，超额依次为 60、1、0、−20、−80、−140 基点。刚好持平也未通过。

六例复现历史 v3.2 的汇总算术。此处未引入原档案的 86 条记录，也未用筛选后的真实股票进行检验。该样例能检查时点和计算，不能证明样本的统计独立性或策略有效性。

## 合并前如何查隔离

- [团队封存](../services/research/pilot_teams.py)把每个逻辑席位绑定到本轮团队和任期。反方先记录失效依据，经理只可封存一次。T0 为 12 月 28 日 16:20，T1 为 16:48。A 在 16:26、C 在 16:32、B 在 16:43 封存。截止前不可横向查看，截止后缺席不能补交。C 独立读取原始量能，采用三倍门槛，仅接受 DeepSeek 或千问席位。D 在 16:50 复算，仅限实验，不签署目标。
- 队内笔记、检索、缓存和导出按席位校验。跨队人工转述单记来源、接收方、摘要、起止时点，受影响席位退出本轮无干预比较。这是内存中的权限模型，尚无独立进程沙箱、长期记忆或总监 T2 决策。
- [留出登记](../services/quant/pilot_holdout.py)用 SQLite 写事务一次提交同谱系样本区间与复算结果，再返回结果。同一申请重读封存值，改名、改版本或部分重叠不能再次申报新证据。保留 v1 失败、v1-copy 被拦、v2 等待新资料三条记录。应用每次演练创建独立内存库。临时文件库的重开、竞争和回滚只在测试中执行，生产计划的跨会话登记尚未接入。

## 受限内置工具与日内预算

开发分支的[团队机动额度](evidence/p2/team-limits.md)沿用下列各队次数，另用 18 项云端合成任务检验两窗和全局并发。B 队、A 队、C 队在这里按相同日次数上限接受检查。工具演练和三路演练各自从零开始。

[资源演练](../services/research/pilot_resources.py)和 [PilotResources 回执](../packages/contracts/pilot_resources.py)可独立复算。入口没有参数，返回固定字段，不接受代码、网址、路径或自带样本。

```bash
.venv/bin/python - <<'PY'
from services.research.pilot_resources import run_resources
from packages.contracts.pilot_resources import PilotResources

r = PilotResources.model_validate(run_resources())
print(r.total, r.initialFree, r.grantedE, r.remainingFree)
print(r.comparisonBefore, r.comparisonAfter, r.peakRunning, r.peakQueued)
print(r.completed, r.cancelled, r.failed, r.unknown, r.resultBp)
print(r.checks)
PY
```

前三行应为 `100 35 10 25`、`45 45 2 2`、`1 1 1 1 2500`。次数、并发和基点分别计量。所有调度仅代表一个模拟日，不消耗任何模型额度。

| 预留对象 | 试点请求数 | 边界 |
| --- | ---: | --- |
| 机构复核 | 10 | 与团队分开核对 |
| A、B、C | 各 15 | 三队本轮合计 45 次只供受控对照，临时任务不得占用或修改上限 |
| D | 10 | 留作独立实验 |
| 机动 | 35 | 总额 100 减去前述 65 次。给 E 10 次后，机动余 25 次 |

[内置算子](../services/research/pilot_tools.py)只读四条独立合成超额收益，依次为 120、−50、40、70 基点。`mean_excess` 得到平均超额 45 基点。`loss_share` 计算其中低于基准的比例，1 ÷ 4 = 25%，以 2,500 基点返回。这四条数据不使用 B 队的六个区间，也不进入其统计。

1. D 和机构先各占一个并发名额。E 的两项申请按先后顺序排队，高峰时在途 2 项、排队 2 项。
2. E 取消第二项排队请求，退回该队尚未派发的次数。D 完成计算，E 第一项按序获派。机构任务因输入超过本次试验上限而失败，保留失败原因和已用次数。
3. E 第一项模拟丢失回执，保留调用次数和并发占用。相同请求重读待核状态，换内容复用原编号会被拒绝。E 停用后不能新增申请。既有分配不回拨，不动三队对照预算。迟到回执只核账，不采用结果，不自动重跑。

队列使用进程内锁保护分配、排队及核账。两个并发名额是模拟中的在途上限。测试另用四个线程争抢同一份配额和任务，核实同一操作只执行一次。当前没有跨进程持久队列、跨日核账、真实计费或多进程任务调度。

### 资源限制的证据范围

- `checks` 逐项列出按预期拦截的反例。`code`、`network`、`write` 都在固定算子清单处被拒绝。无解释器入口、网络客户端和写入工具。测试拦截文件、数据库、进程及套接字调用，核对原始输入未变。
- `memory` 用 15 字节上限拒绝 16 字节的固定输入，检查发生在解码前。`timeout` 用零时限立即拒绝。另有受控时钟在计算结束时到期的测试。常规工具限 16 字节输入、250 毫秒，循环中和返回前均核时。
- 纯函数不改进程限制。独立计算走[既有工作进程](../apps/server/jobs.py)的 `--worker` 入口调用 `run_resources_worker()`。Linux 下只对该子进程收紧软限额，CPU 累计用时向上取整后再留 2 秒、虚拟地址空间 512 MiB，普通文件扩展、核心转储与进程数的上限均设为 0。已有更严限制保持不变，退出计算时恢复原值。测试在临时子进程读取生效值与恢复值，不主动耗尽主机资源。其他系统仍只运行静态算子。
- 上述限制不能证明任意代码已安全隔离。没有开放用户或模型生成的程序，也未通过网络命名空间、文件系统沙箱或生产级进程隔离验收。真实工作进程中断后的持久补账仍待接入。

## 回归范围

```bash
.venv/bin/python -m pytest -q tests/quant/test_pilot_study.py tests/research/test_pilot*.py
```

[24 种通道与场景组合](../tests/research/test_pilot.py)、[协议与撤权反例](../tests/research/test_pilot_cloud.py)和[样本外复算及并发留出](../tests/quant/test_pilot_study.py)覆盖[模型专项](checks-1.0.0.md#models)的 AI03 至 AI06、AI08、AI10 及[团队专项](checks-1.0.0.md#teams)的 2.1、2.2、2.5 部分离线条件。[资源演练测试](../tests/research/test_pilot_resources.py)另覆盖 2.4 的受限内置计算和 2.6 的日内配额与过载排队。真实通道许可、模型表现、费用账期、生产隔离和前瞻绩效均不在本次验收内。

新增的[运行限制检查](evidence/p2/worker-limits.md)通过本机无参数操作，单独核对固定程序的五个进程结果。本机后台核对声明的条件与实测状态，未开放任意程序。
