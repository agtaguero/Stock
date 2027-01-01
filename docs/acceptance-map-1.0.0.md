# 观潮 Stock 1.0.0 · 验收分配表

**2026-12-28　96 项既有场景已安排主责和复核　·　P0 已开始离线复验**

[开发计划](development-1.0.0.md) · [工作包](development-agents-1.0.0.md) · [产品与专项原文](checks-1.0.0.md) · [桌面原文](design/1.0.0/acceptance.md) · [复验及记录](#repeat)

每个编号只在首次安排验证的阶段计一次。点击编号查原文，具体输入和通过条件以原文及[定稿修订](design/1.0.0/revisions.md)为准。表中的主责负责准备样例、执行检查和保存证据，复核人用另一条路径确认。主责属于开发角色，与产品中负责投资的团队无关。

| 阶段 | 业务 | 行情 M | 模型 AI | 桌面 UI | 合计 | 复验重点 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| [P0](#p0) | 4 | 8 | 0 | 7 | 19 | 多屏和缩放从首版测起，跨区数据后续再接 |
| [P1](#p1) | 5 | 1 | 10 | 3 | 19 | R2 回执基础、外发及费用边界 |
| [P2](#p2) | 6 | 2 | 3 | 10 | 21 | R1 样本身份、R3 线索焦点 |
| [P3](#p3) | 7 | 1 | 1 | 3 | 12 | 逐分复算、故障恢复和成交资格 |
| [P4](#p4) | 9 | 0 | 0 | 4 | 13 | R2 操作顺序、调权分支 |
| [P5](#p5) | 5 | 0 | 2 | 5 | 12 | R2 过期重试、R3 选项和全量回归 |
| **合计** | **36** | **12** | **16** | **32** | **96** | 重跑不增加场景数 |

**怎样读结果**　仅用固定数据能验证的界面和状态标为「局部通过」，列出未接入的依赖。未满足原场景的全部条件时，不能计为完整通过。线上行情比测、授权模型试运行、整月对账和发布检查另留专项记录，不用这 96 项替代。

<a id="p0"></a>

## P0　工程与日常看盘 · 19 项

[阶段计划](development-1.0.0.md#p0) · [主责工作包](development-agents-1.0.0.md#p0)

[P0 逐项执行手册](p0-acceptance-1.0.0.md#cases) · [真机与输入](p0-acceptance-1.0.0.md#visual) · [性能测量](p0-acceptance-1.0.0.md#performance) · [交付判定](p0-acceptance-1.0.0.md#release)。这些细则沿用下表 19 项编号，不增加场景数。

| 原编号 | 主责 | 复核 | 本项要提供的证据 |
| --- | --- | --- | --- |
| [0.1](checks-1.0.0.md#base) | Core | Data | 从空库启动和重开，旧目录、锁、进程与更新通道无变化 |
| [0.2](checks-1.0.0.md#base) | Desktop | Research | 保留 5,000 条报价和 5,000 条历史记录下的检索、切股、负载及恢复测量 |
| [0.3](checks-1.0.0.md#base) | Data | Research | 改未来行情、更正财报与退市名单，早期快照无变化。P3 再比实际目标和委托 |
| [0.4](checks-1.0.0.md#base) | Data | Core | 保留同日冲突样本，区分未知、缺价与停牌 |
| [M02](checks-1.0.0.md#market) | Data | Desktop | 同码不同市场、股与手的原值及标准值可对照 |
| [M03](checks-1.0.0.md#market) | Data | Core | 旧值、未来值、重复、乱序和校时异常不会刷新有效时点 |
| [M04](checks-1.0.0.md#market) | Data | Research | 同一时点的冲突与正常变价分开，盘口和最新价分别判定 |
| [M05](checks-1.0.0.md#market) | Data | Desktop | 竞价、午休、合法空档与真实缺分钟的图表和事件记录一致 |
| [M06](checks-1.0.0.md#market) | Data | Core | 限流、拒绝、字段变化和切源有记录。P3 重验断流期间不撮合 |
| [M07](checks-1.0.0.md#market) | Core | Desktop | 序号缺失和重连后恢复同一快照，限额内订阅。P3 重验挂单不会重复 |
| [M09](checks-1.0.0.md#market) | Data | Research | 财务更正、晚回填、退市及只有日期的公告均按当时可见版本重建 |
| [M10](checks-1.0.0.md#market) | Data | Core | 回填中断、重试、修订只发布完整版本，旧批次仍可复现 |
| [UI01](design/1.0.0/acceptance.md#market) | Desktop | Core | AI 关闭时自选为空，可搜股、看图和设提醒。模型外发为零 |
| [UI02](design/1.0.0/acceptance.md#market) | Desktop | Research | 松云材料缺日 K 仍留原股，比较示例须主动进入。P2 连真实课题再测 |
| [UI03](design/1.0.0/acceptance.md#market) | Desktop | Data | 白杉光学部分成交与北榆食品空状态可区分。P3 连真实模拟委托再测 |
| [UI04](design/1.0.0/acceptance.md#market) | Desktop | Data | 换尺、主源中断和补录可辨。P3 复核过期价不能成交 |
| [UI05](design/1.0.0/acceptance.md#market) | Desktop | Data | 10:32:59 至 10:33:05 四个时刻逐项核对，P1 复测实际提醒和派工 |
| [UI06](design/1.0.0/acceptance.md#market) | Desktop | Research | 四个来源进入同一时点，退出和回到现在可区分。各工作区接入后重验 |
| [UI32](design/1.0.0/acceptance.md#input) | Desktop | Core | 先核原生窗口、主题、字号、输入与多屏，各期复跑新增页面 |

<a id="p1"></a>

## P1　任务与授权 · 19 项

[AI01、AI02、AI03、AI06 的岗位预检](evidence/p2/routing.md)只覆盖离线输入，不视为获准登录、模拟账户授权或真实跨设备使用。

[阶段计划](development-1.0.0.md#p1) · [主责工作包](development-agents-1.0.0.md#p1) · [当前离线证据与剩余范围](evidence/p1/README.md#cases)

| 原编号 | 主责 | 复核 | 本项要提供的证据 |
| --- | --- | --- | --- |
| [1.1](checks-1.0.0.md#research) | Research | Data | 三次送达仅一题，更正只触发一次复查，保留两个版本 |
| [1.2](checks-1.0.0.md#research) | Research | Data | 拒绝错股、错字段、错日和单位混用的证据引用 |
| [1.3](checks-1.0.0.md#research) | Core | Research | 启动失败、限流、未知请求和重复进度均能恢复且无重复计费 |
| [1.4](checks-1.0.0.md#research) | Core | Desktop | 关窗、停止、撤权后分别重启，旧结果被拦截。P3 复测无新指令 |
| [1.5](checks-1.0.0.md#research) | Core | Data | 休眠跨过交易时段，登记缺口和可补资料。P3 复验不补交易 |
| [M11](checks-1.0.0.md#market) | Data | Core | 仅本地可读的资料不能外发、保存原文或导出，撤权后停止对应任务 |
| [AI01](checks-1.0.0.md#models) | Core | Desktop | 登录、获准外发、后台运行和模拟交易逐层核权，未获准的请求数为零 |
| [AI02](checks-1.0.0.md#models) | Core | Research | 本机许可不能延伸到服务器，关窗再连接后仅一份计划运行 |
| [AI03](checks-1.0.0.md#models) | Research | Core | 模型不可用、能力不符与版本变更分别记录，受控角色不自动替换 |
| [AI04](checks-1.0.0.md#models) | Research | Data | 公告或工具文本不能自行扩大权限，续问、缓存和导出也遵守限制 |
| [AI06](checks-1.0.0.md#models) | Core | Research | 短周期和周额度按更紧限制执行，余量未知不新增扣费 |
| [AI07](checks-1.0.0.md#models) | Core | Data | 两任务争用 3 元仅可预留一笔 2 元，结算 1.20 元后余额 1.80 元 |
| [AI08](checks-1.0.0.md#models) | Core | Research | 预留、发出待核、回答截断三处中断，跨月重启无重复请求 |
| [AI09](checks-1.0.0.md#models) | Core | Data | 零预算、失效报价、未知上限拦截付费，实际超支有差异和冻结记录 |
| [AI10](checks-1.0.0.md#models) | Core | Desktop | 撤权拦截、停止后旧结果不可继续。P3 补验迟到结果不能发单 |
| [AI15](checks-1.0.0.md#models) | Research | Data | 按存档单价和任务量复算各覆盖档与替代成本，未知报价不写零 |
| [UI16](design/1.0.0/acceptance.md#receipts) | Desktop | Core | 七项开关、费用和资料预览一致，离线演练或只保存不会启动 |
| [UI17](design/1.0.0/acceptance.md#receipts) | Desktop | Data | 接收方、字段和撤权范围可查，无自动付费。P2 复验 C 队独立授权 |
| [UI24](design/1.0.0/acceptance.md#receipts) | Desktop | Core | 关窗、暂停单队、停计划、撤权与断联分别显示。P3 复验持仓和撤单 |

<a id="p2"></a>

## P2　团队与实验 · 21 项

[UI07、UI08 和 UI31 的桌面与接口记录](evidence/p2/intake.md)适用于虚构演示档案，实机高倍率和正式抽查仍待验证。

[UI09 两题与角色复核](evidence/p2/seals.md)仅覆盖演示时点。任期考核与身份授权需分别验证。

[UI15 工具版本和停用](evidence/p2/impact.md)在固定演练中保留初版失败。生产隔离与持久停用另验。

[2.2 换队复核](evidence/p2/private.md)已在临时库中覆盖换任、切换、恢复与摘要干预。生产身份、设备和副本另验。

[2.3 并列复核](evidence/p2/tied-sample.md)　离线验证了本机顺序、完整等权成员、匿名题面和时点修订。个人表保留在浏览器或桌面本页，不能交给模型。

[2.4 的本机检查](evidence/p2/worker-limits.md)已验证固定程序的限制和临时队列。外来程序、设备管理与长期隔离另验。

[2.5 留出预占](evidence/p2/holdout.md)保留崩溃和重试证据。[2.6 机动额度](evidence/p2/team-limits.md)区分获配、排队和实际消耗。

[M01、M12 行情采集与覆盖率](evidence/p2/market.md)和 [AI05、AI12、AI13 同题复核](evidence/p2/pairing.md)均先用固定数据。详见[同题对照](evidence/p2/benchmark.md)和 [C 队反方](evidence/p2/c-challenge.md)。未取得许可的真实采集和云端联测仍待验收。

[阶段计划](development-1.0.0.md#p2) · [主责工作包](development-agents-1.0.0.md#p2)

| 原编号 | 主责 | 复核 | 本项要提供的证据 |
| --- | --- | --- | --- |
| [2.1](checks-1.0.0.md#teams) | Research | Core | 封存截止前看不到其他队结论，超时保持缺席，讨论只影响后续判断 |
| [2.2](checks-1.0.0.md#teams) | Research | Desktop | 私有检索、缓存、导出均隔离，用户转述的干预与严格盲测分列 |
| [2.3](checks-1.0.0.md#teams) | Data | Research | 匿名化前固定并列顺序，更换行序和编号不改变候选或等权基准 |
| [2.4](checks-1.0.0.md#teams) | Core | Data | 工具越权、超时、超资源和无隔离环境均有拒绝记录及只读输入比对 |
| [2.5](checks-1.0.0.md#teams) | Core | Research | 同谱系留出并发预占、崩溃和重试仅消耗一次，旧样本资格不重置 |
| [2.6](checks-1.0.0.md#teams) | Core | Research | 新增团队只能使用机动额度，超限并发排队。P5 连真实孵化流程复验 |
| [M01](checks-1.0.0.md#market) | Data | Core | 多窗、多队和工具共用一份获准采集，旧进程失去发布权，私有订阅隔离 |
| [M12](checks-1.0.0.md#market) | Data | Research | 名录 100、应验 98、合格 92，覆盖率 93.88%。P4 核实额外信息不参与共同排名 |
| [AI05](checks-1.0.0.md#models) | Research | Core | 加审不能代签，B 工具不能写账，C 不依赖 GPT 摘要，私有会话隔离 |
| [AI12](checks-1.0.0.md#models) | Research | Data | 资料、对手摘要和预算干预会退出严格配对，费用和失败记录仍保留 |
| [AI13](checks-1.0.0.md#models) | Research | Data | 按时率按全量算，正确率按共同题算，共同题为零时证据不足 |
| [UI07](design/1.0.0/acceptance.md#experiments) | Desktop | Research | 31 条线索与 12 件工作分别加总，回到收到时仅见 9 条，因果待证 |
| [UI08](design/1.0.0/acceptance.md#experiments) | Desktop | Research | 合并、放下、唤醒、到期抽查均可追溯，漏选不追记收益 |
| [UI09](design/1.0.0/acceptance.md#experiments) | Desktop | Core | 封存后才展示独立判断，经理任期分开。P5 复验换任后的归属 |
| [UI10](design/1.0.0/acceptance.md#experiments) | Desktop | Data | 成本 1.4 个百分点、净收益 4.2%，试算成本 0.6 只打平，原成绩不变 |
| [UI11](design/1.0.0/acceptance.md#experiments) | Desktop | Research | R1 筛选后优先保留原编号，组外选首条，空结果清空摘要和高亮 |
| [UI12](design/1.0.0/acceptance.md#experiments) | Desktop | Data | R1 55、29、2 当前分组与历史 31 分开，方向键只在组内移动 |
| [UI13](design/1.0.0/acceptance.md#experiments) | Desktop | Research | R1 核重叠信号和跨策略入场时点，返回原编号，缺价明确显示 |
| [UI14](design/1.0.0/acceptance.md#experiments) | Desktop | Data | R1 收 6 条、有效 5/60，N006 未到期不揭盲。P5 从月报重入再测 |
| [UI15](design/1.0.0/acceptance.md#experiments) | Desktop | Core | 工具的失败、修复、复跑、范围和停用可追溯，研究权限不含账户写入 |
| [UI31](design/1.0.0/acceptance.md#input) | Desktop | Research | R3 聚合后六条线索可逐条定位，三次 Esc 焦点正确，实际热区至少 24 × 24 CSS 像素 |

<a id="p3"></a>

## P3　模拟账户与交易 · 12 项

[阶段计划](development-1.0.0.md#p3) · [主责工作包](development-agents-1.0.0.md#p3)

| 原编号 | 主责 | 复核 | 本项要提供的证据 |
| --- | --- | --- | --- |
| [3.1](checks-1.0.0.md#execution) | Core | Data | 完整组合合成与风险裁剪后仍合计 100%，示例现金从 69.7% 到 72.7% |
| [3.2](checks-1.0.0.md#execution) | Core | Research | 目标 5,500 股扣现持和有效挂单后最多新增 2,000 股 |
| [3.3](checks-1.0.0.md#execution) | Core | Research | 全现金、正权重缺报、零权重暂停分别产生减仓、冻结或继续 |
| [3.4](checks-1.0.0.md#execution) | Core | Data | 盘后公告不触发原收盘价成交，次日买不到和停牌均有理由 |
| [3.5](checks-1.0.0.md#execution) | Core | Data | 当日新买不可卖，部分成交与重复回报在重启后仍只记一次 |
| [3.6](checks-1.0.0.md#execution) | Core | Research | 行业重叠和跌停无法卖出同时发生时保留实际超限与待处理风险 |
| [3.7](checks-1.0.0.md#execution) | Core | Desktop | 停止发生在模型返回和下单之间时不新增指令，已成交仅对账一次 |
| [M08](checks-1.0.0.md#market) | Data | Core | 同秒顺序不明、事件早到达晚及过期报价不得用于成交，重复事件至多成交一次 |
| [AI11](checks-1.0.0.md#models) | Research | Core | 核对团队、总监错过截止时的版本有效期。P4 复验缺报不等于主动维持配置 |
| [UI18](design/1.0.0/acceptance.md#receipts) | Desktop | Research | 单股有意向却未过线时有效目标为零。P4 复验权重 35% 与实际 30.6% 分列 |
| [UI22](design/1.0.0/acceptance.md#receipts) | Desktop | Core | 部分成交只撤未成量，已成持仓与费用不变。P4 复验恢复须另行提案 |
| [UI23](design/1.0.0/acceptance.md#receipts) | Desktop | Data | B 队暂停保留持仓，1 项验证与 2/3 并发可解释，1.20 元与 0.36 元分别对平 |

<a id="p4"></a>

## P4　总监与调配 · 13 项

[阶段计划](development-1.0.0.md#p4) · [主责工作包](development-agents-1.0.0.md#p4)

| 原编号 | 主责 | 复核 | 本项要提供的证据 |
| --- | --- | --- | --- |
| [4.1](checks-1.0.0.md#allocation) | Core | Data | 评分样例 75.83 分，零分母时显示不足，不挪动其他分项的权重 |
| [4.2](checks-1.0.0.md#allocation) | Core | Research | 区分传输重试与主动重复，执行质量例为 50 分 |
| [4.3](checks-1.0.0.md#allocation) | Core | Data | 60 日净值不足以评价未成熟的长期预测，按主期限独立计算合格区间 |
| [4.4](checks-1.0.0.md#allocation) | Core | Data | 从 C 向 B 调 5 个百分点占用 500 基点，当月超额被拒，紧急降配只转现金 |
| [4.5](checks-1.0.0.md#allocation) | Core | Research | 零配置恢复和新队试配按剩余额度分步执行，现金非负且共 10,000 基点 |
| [4.6](checks-1.0.0.md#allocation) | Data | Core | 同一状态分叉，只改变当次调配。后续调配不污染 5、20、60 日对照 |
| [4.7](checks-1.0.0.md#allocation) | Core | Research | 总监连续落后触发预登记的降权与复验，数据不全不误判 |
| [4.8](checks-1.0.0.md#allocation) | Core | Data | 取得试配资格与首次获配分开记时，动态与固定名单按各自规则更新 |
| [4.9](checks-1.0.0.md#allocation) | Research | Data | 行业目标从 25.5% 到 24%，持仓受阻后另列真实行业权重 |
| [UI19](design/1.0.0/acceptance.md#receipts) | Desktop | Core | 七条规则、重核、目标切换、委托生效与后续成交依次可查 |
| [UI20](design/1.0.0/acceptance.md#receipts) | Desktop | Core | R2 三个操作号时间一致，重复发送只执行一次，旧回执不覆盖较新暂停 |
| [UI21](design/1.0.0/acceptance.md#receipts) | Desktop | Research | 明确继续、重核失败、到时作废各自有正确结果，作废直接到对应回执 |
| [UI26](design/1.0.0/acceptance.md#month) | Desktop | Data | 生效 8 件与作废 7 件分别核对 30 天和 20 个交易日的口径。P5 接真实月报再测 |

<a id="p5"></a>

## P5　长期运行与恢复 · 12 项

[阶段计划](development-1.0.0.md#p5) · [主责工作包](development-agents-1.0.0.md#p5)

| 原编号 | 主责 | 复核 | 本项要提供的证据 |
| --- | --- | --- | --- |
| [5.1](checks-1.0.0.md#evolution) | Research | Core | 孵化、试配、降级、合并和改名保留谱系与失败，不能继承优良成绩 |
| [5.2](checks-1.0.0.md#evolution) | Research | Data | 逻辑证伪但盈利、证据支持但未到期，均不能写成已验证经验 |
| [5.3](checks-1.0.0.md#evolution) | Core | Data | 六个关键步骤逐点中断并恢复，与不中断的确定性回放逐分一致 |
| [5.4](checks-1.0.0.md#evolution) | Research | Desktop | 无人提问一个月仍有新题、去重、复盘、未决事项和下月计划 |
| [5.5](checks-1.0.0.md#evolution) | Research | Core | 资产、订单和高水位连续，原判断和继任者的新选择各归其主 |
| [AI14](checks-1.0.0.md#models) | Core | Research | 换任与回退保留原成绩，候选总监不能自评、改基准 |
| [AI16](checks-1.0.0.md#models) | Data | Core | 取消和延后分列，实际支出与模拟净值分离，回放不产生新调用 |
| [UI25](design/1.0.0/acceptance.md#month) | Desktop | Research | 离开不足 7 天、满 7 天和 30 天分别验收，重大异常立即提示 |
| [UI27](design/1.0.0/acceptance.md#month) | Desktop | Research | 正式对照、小模型成本实验和暂停的费用与计分分开，旧段保持封存 |
| [UI28](design/1.0.0/acceptance.md#month) | Desktop | Core | R2 两种待办顺序的实际时刻一致，08:10 截止点固定，待办归零后不复活 |
| [UI29](design/1.0.0/acceptance.md#month) | Desktop | Data | R2 余额按 3、1、3、1 元变化。08:34 不再把 08:30 写成下一次重试 |
| [UI30](design/1.0.0/acceptance.md#input) | Desktop | Core | R3 焦点、选中值、读屏和确认动作一致，二次确认前不启动付费任务 |

<a id="repeat"></a>

## 跨期复验

| 何时重新验证 | 必须重新核对的证据 |
| --- | --- |
| P1 接入真实任务 | 复测 UI05 的提醒与派工、M07 的重连去重和 M09 的时点。撤权和重连后，新的任务与旧的回执各归其位 |
| P2 接入团队和实验 | 复测 UI02、UI06、UI17 与 M10。核对从原股到课题、从画面到封存快照的完整路径。重验模型与工具能否取得超范围资料 |
| P3 接入实际模拟账本 | 重验 0.3、1.4、1.5、M03、M04、M06、M07、AI01、AI10、UI03、UI04、UI06、UI24。核时钟异常和单边盘口下的实际处置。对 P2 回测和 P3 账户输入同一组交易事件，说明每一笔差异 |
| P4 接入调权 | 重验 M12、AI11、UI18、UI22。迟到结果、缺报和过期提案不能偷偷改动配置，回测与前瞻不可混排 |
| P5 接入换任、孵化和月报 | 重验 2.6、UI09、UI14、UI26。复跑全部 96 项，按环境区分局部通过、完整通过、失败、受阻和未测 |
| 每次改变公共接口、主题、输入或窗口 | 重跑受影响场景和 UI32。涉及 R1 时核 UI11～14，R2 核 UI20、UI28～29，R3 核 UI30～31。未实现的入口保留待验项 |

**验收记录模板**　每次执行单独记录，保留失败和复测的先后关系。仓库中只放脱敏证据与可公开的虚构输入。涉及真实账号、账单和受限数据的原始记录留在授权范围内。

| 记录项 | 必填内容 |
| --- | --- |
| 定位 | 日期、场景编号、阶段、工作包、提交、平台、版本、执行者及复核人 |
| 条件 | 合成或真实时间、窗口与缩放、数据和规则版本、权限、固定回执或实际环境 |
| 复现 | 入口与操作、触发时刻、预期值、不得发生的动作、实际结果与差异 |
| 证据 | 脱敏截图、事件顺序、可复算清单、账务差额或独立复核结论 |
| 处置 | 当前状态、未覆盖范围、影响的版本、后续责任人、修复提交与复验时间 |

**发布前另查**　[五日行情比测](checks-1.0.0.md#live) · [模型授权及完整账期](checks-1.0.0.md#model-live) · [真实前瞻与资格](development-1.0.0.md#live) · [安装、升级和发布](development-1.0.0.md#release)。
