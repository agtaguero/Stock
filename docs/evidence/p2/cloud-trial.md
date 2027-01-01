# 交付都完成了，个人预留还够吗

[离线页](cloud-trial.html) · [14 天数字模板](cloud-trial.csv) · [事先约定](../../../tests/performance/cloud-trial.md) · [授权试运行要求](../../checks-1.0.0.md#model-live)

**全程离线。** 这是供本人记录和复核的一步。演练的日期、服务、编号、权限、额度、金额和交付都是虚构值。程序没有登录、校验权益、发请求、扣费、拨给新团队或调度模型的能力。即使填入本人数字，也不能由此确认服务资格。

## 在电脑或手机上试一次

同一页另有[缓存用量](cloud-meter.md)，可选择三种协议核对一次回复中的去标识数字。它和 14 天的试运行表分别读取，不互相写入。

![两岗按日核对短期和每周预留](trial-desktop.png)

[大字窄窗](trial-compact.png) · [手机布局](trial-light-390.png) · [深色宽屏](trial-dark-1366.png) · [核查提交](https://github.com/agtaguero/Stock/commit/1bab303d07e3613ccc06004d09d0e5537608d60f)

[第一次构建](https://github.com/agtaguero/Stock/actions/runs/53121956358)的虚拟机输入测试发现缺少 14 天模板。补充逐字节校验后，[Ubuntu 24.04](https://github.com/agtaguero/Stock/actions/runs/53122386674/job/164500391725) 和 [Ubuntu 22.04](https://github.com/agtaguero/Stock/actions/runs/53122386674/job/164506927531) 各通过 157 项 X11 和 4 项 Wayland，22.04 另过 7 项 Mutter。[单页检查](https://github.com/agtaguero/Stock/actions/runs/53121955454)从本机文件直接打开，10 种宽度、2 种配色，合计 280 项，另核对 3 次旧读取迟到。网络请求为零。截图使用虚构数据，手机宽度按浏览器模拟。

把 HTML 单独保存，在允许执行本地脚本的浏览器中打开。也可在开发版主窗口点「投研演练 → 云端通道 → 用量月报 → 首批试运行」。不改变演练档案及订阅。

1. 选择「本机开窗」。把截止日改到第 6 条，缺周变化且不满 7 天。第 7 条有一份相邻日的周窗口变化凭据。第 8 条仍可交人工复核。第 9 条短期最低余额为 3 格，个人预留 4 格，应暂停。第 14 条余额已经恢复，仍保留这一天。两岗交付 18/18 和 12/12，请求共 35 次，含 5 轮工具续问。
2. 切到「同机关窗」可看到有单独后台许可时的结果。再看「独立 Linux」，本机许可不能带到服务器，14 天的交付均不能消除许可缺口。浏览时不会替服务器申请权限。
3. 「换周」有窗口编号变化，缺少相应凭据。「缺日」漏了第 6 天，跨过空白日期的变化不计。周一、跨月、余额反弹都不能代替凭据。
4. 「迟到」中 B 队完成 16/18，总监完成 11/12，另有失败、超时、待核各 1 项。第 8 天两路余额未知，已知新增费用为 0，另有一天未定。第 9 天出现 **2 分** 已知费用，仍有一天未知。按量示例单列 17、23、29 分，不能从套餐余额抵扣。所有费用仅为演示数据。
5. 用「读取本人数字表」选择模板。显示本人自记，始终标未验真。换来源或按「清除本表」会清掉本次输入。失败、过大、旧读取迟到均不能带回旧结果。

## 准备一份数字表

每批固定一个账户范围、一台设备、一种模式、一个版本和档位。临时编号映射请单独保存。每份表限 16 KiB、64 行，跨度最多 14 天，UTF-8 可带 BOM。字段按模板顺序。每个观察日最终保留一条，重复整行只算一次，同日冲突或跨批混合会整表拒绝。不要把不同账户、时区、计量单位或不同含义的任务相加。

| 列 | 如何填写 |
| --- | --- |
| day | 统一观察时区，按自然日 YYYY-MM-DD 填，空闲日也保留。可选 2000 至 2099 年 |
| route、host、mode | 套餐为 plan，按量为 openai、deepseek 或 qwen。desk 可配 open、closed。linux 只配 unattended |
| grant、model、tier | G 加 3 位、V 加 3 位、T 加 2 位。变更授权、版本或档位时换表 |
| licensed、listed、fields、background | 应用和用途资格、岗位及模型目录、可外发资料、后台许可。1 为确认通过，0 为未通过，? 为未知。开窗时单独列后台许可，不用于开窗判断 |
| week、reset | 同一周窗口填同一编号，1 至 9999。进入下一窗口时编号加一。变更当天另有凭据填 1，无凭据填 0。未知写 ?。首行不能单独证明变化 |
| shortLeft、shortKeep、weekLeft、weekKeep | 本日扣除全部研究占用和待核预占后的两种最低可用余额、相应个人预留。两窗各自做差，单位各自固定。数值未知写 ?。用量无法分配到正确时间窗时不要猜测 |
| bJobs、bDone、dirJobs、dirDone | B、总监各自的派发和完整交付数。按派发日归集，逐日分母独立。交付须有有效用量依据。只统计首批岗位 |
| requests、tools | 请求次数含重试和工具续问。工具续问是请求的子集。无任务日两列写 0。任务和请求各列最多 6 位自然数 |
| failed、timeouts、pending | 三种未交付状态互斥，与两岗交付数相加等于派发数。待核保留原任务归属。有迟到凭证可另存修订表，原表留作对照 |
| peakSec、personal、extraFen | 当日最高等待秒数、是否影响个人使用（1 是、0 否）、当天新增费用（分），未知写 ?。不把固定订阅重复扣入。未提供的时间与金额不填 0 |

仅接受固定字段和半角字符。不要填个人身份、模型原文、账户、密钥、持仓或收件信息。表中日期是汇总的归属日。改变截止日只截取现有日记录，无法证明当时已知或补出文件首尾之外的缺失。按量服务仍关闭。自记结果不替代授权凭据、独立对账、峰时验证、费用预测、完整月度账单或后续放量决定。

## 交叉核对

[前端](../../../apps/desktop/renderer/pilot/cloudTrial.ts)与[独立合成计算](../../../tests/performance/cloud_trial.py)逐列比较 9 组共 125 段记录，包括每一个截止日。另组合两窗 256 个余额边界。桌面与单页按需加载同一组件，无实时定时器。窄屏模拟不能代替手机真机。

```sh
uv run python -m tests.performance.cloud_trial
uv run pytest tests/performance/test_cloud_trial.py
pnpm exec vitest run tests/contracts/cloud-trial.test.ts
node infrastructure/development/trial-page.mjs --check
CHROMIUM_BIN="$(command -v google-chrome)" node tests/platform/p2-trial.mjs
pnpm build
pnpm test:e2e tests/e2e/pilot19.spec.ts --grep 首批试运行
```
