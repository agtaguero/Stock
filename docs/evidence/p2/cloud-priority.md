# 总监晚一秒排队，谁能让位？

在开发版打开「投研演练 → 云端通道 → 额度预留」，点「总监晚一秒排队，谁能让位？」。这里使用[事先登记的清单](../../../tests/performance/cloud-priority.md)与[本机试算结果](cloud-priority.json)。没有查询套餐、登录模型或提交持仓。所有数字都是合成单位，不能用格数推断真实额度或费用。

![只能推迟公开整理时的窄窗](priority-small.png)

[本机宽屏](priority-wide.png) · [受测提交](https://github.com/agtaguero/Stock/commit/18df1e6d7d273f155fb9bce0a596692d6b4af7bd) 在 [Ubuntu 24.04](https://github.com/agtaguero/Stock/actions/runs/53096383149/job/164419207597) 和 [Ubuntu 22.04](https://github.com/agtaguero/Stock/actions/runs/53096383149/job/164426095465) 各通过 138 项 X11、4 项 Wayland，22.04 另过 7 项 Mutter。完整检查都包含跨批额度测试。单独截图任务的标题筛选未涵盖本项，图来自同一版的本机测试。

## 自己试三次

保持短期 12、本周 7。两个数字均已分别扣除个人预留和未核实的外部占用。总监需要 2 格、持仓风险复核需要 1 格。首批 B 经理 2 格、受控对照 1 格、公共整理 1 格、D 额外探索 2 格、普通提取 1 格，合计 7 格，全都还没交接。

| 允许推迟 | 总监 | 持仓风险复核 | 首批变化 | 最终预留 |
| --- | --- | --- | --- | ---: |
| 全部固定 | 拒绝 | 拒绝 | 无 | 7 格 |
| 仅公共整理 | 拒绝 | 排入 | 只推迟整理 1 格 | 7 格 |
| 整理、额外探索与提取 | 排入 | 排入 | 总监到达时推迟整理和探索，整笔让出 3 格。余下的 1 格可用于复核 | 7 格 |

再把本周滑到 12。无需任何让位，两项都可排入，剩余 2 格。将短期改到 0。原来 7 格已经高于当前限制，两项都不能排入，旧任务交接前须重新核验。预留并不占用并发席位，交接时仍需有空位。

## 跨批为何不同

在[旧版本](https://github.com/agtaguero/Stock/commit/8e52a95)，仅加总监这一项，六项同批提交会优先接纳总监、拒绝额外探索。先提交普通五项，下一秒再提交总监，总监被拒，旧队列未变。此前没有约定哪一项可推迟。现在旧名册仍按全部固定处理。只有新名册中事先许可的可选工作能让位。

[预留模块](../../../services/research/p2_reservations.py)在同一次写事务中核对原有状态和两窗缺口。按整理、额外探索、提取的顺序考虑让位。同类先考虑截止较远的项目。先试算完整让位和岗位资格，再记录释放及换入任务号。两窗已扣减的个人预留、外部待核、已交接和用量未明的请求均不能借用。固定比较、独立反方和保底研究不让位。持仓风险岗位需要单独的能力记录。普通评阅授权不能代替它。

## 核对记录

[后端](https://github.com/agtaguero/Stock/commit/6ee94a78c60d320b390a420be92f3a20d382bbb6)将两个窗口的 13 个档位和四种名册组合，共 676 组。独立程序逐组列出允许推迟的任务组合，选择按顺序释放最少项且两窗都容得下的一组。结果为两项都能排入 110 组，仅总监 44 组，仅持仓复核 52 组，两项都没排入 470 组。其中 154 组实际推迟过至少一项。分布来自枚举，不能当作实际排队成功率。

[桌面](https://github.com/agtaguero/Stock/commit/18df1e6d7d273f155fb9bce0a596692d6b4af7bd)按较紧的窗口读取 52 份结果，另做 676 次核对。分别检查两个余额、缺口、让出的任务、换入的岗位和剩余预留。首次本机窄窗测试要求 425 像素，比[应用最小宽度](../../../apps/desktop/main/windowBounds.ts)少 1 像素。改为 426 后两组窗口测试都通过。

本机 262 项关联回归包含两个进程争用同一份旧预留、交接先完成、重复提交、资格变更、恢复失效、先释放再插入时中断。复核方不能回收其他计划、工作区、账号、主机和授权版本的额度。旧工作释放后不能凭原编号重新申请，恢复副本仍处于停止状态。

```bash
.venv/bin/python -m tests.performance.cloud_priority
.venv/bin/python -m pytest -q tests/research/test_cloud_priority.py tests/research/test_p2_reservations.py tests/research/test_p2_routing.py tests/research/test_p2_reconcile.py
pnpm exec vitest run apps/desktop/renderer/pilot/priority.test.ts
```

这项检查没有确认服务端的剩余额度、刷新规则、额外点数或持仓资料的外发资格。实际出站、模型调用、支出和实盘委托均为零。
