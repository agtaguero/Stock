# 手机已有提醒，凭证恰好与逐笔同秒

[登记时间和分母](../../../tests/performance/print-receipts.md) · [两天的原月报](journey.md) · [本机协议](transport.md) · [单日盘口](book-proof.md) · [B 队延迟](../../team-following.md#delay)

在开发版打开「投研演练 → 模拟月报」，展开「同秒获证，赶得上这一笔吗？」。该区单独固定为等 1 分钟，不改上方所选的个人等待档。两天分别试，卖出试算假定前一天已经买到 1,000 股。样例不发送提醒、不读取手机、不提交委托。

![同一秒附近的两路时点与买卖结果，合成窄窗](print-compact.png)

[本机桌面](print-desk.png) · [受测代码](https://github.com/agtaguero/Stock/commit/5e338e472dad4c450ffeb2190ca71f9c91b4fa76) 在 [Ubuntu 24.04](https://github.com/agtaguero/Stock/actions/runs/53095425245/job/164416217438) 和 [Ubuntu 22.04](https://github.com/agtaguero/Stock/actions/runs/53095425245/job/164423352395) 各通过 138 项 X11、4 项 Wayland，22.04 另过 7 项 Mutter。安装版完整检查都执行了同秒测试。单独的截图任务按标题筛选时未收录本项，图来自同版本的本机测试。

## 动一下凭证的时间

上海时间 09:30:00 生效。手机 09:30:10 送达，09:31:10 等满一分钟。唯一逐笔为 09:31:15。先让邮件保持「仅受理」。改为「13 秒送达」时，邮件 09:30:13 送达，09:30:40 取得证明，09:31:13 等够。

| 手机获证 | 邮件状态 | 两路比较 | 买入试算 | 卖出试算 |
| --- | --- | --- | ---: | ---: |
| 09:31:14 | 仅受理 | 手机早一秒 | 1,000 股 | 400 股 |
| 09:31:15 | 仅受理 | 同秒，不能推测谁先到 | 0 股 | 0 股 |
| 09:31:16 | 仅受理 | 截至逐笔无证明 | 0 股 | 0 股 |
| 09:31:15 | 13 秒送达 | 邮件早两秒 | 1,000 股 | 400 股 |
| 09:31:15 | 15 秒送达 | 两路同秒，保留双方 | 0 股 | 0 股 |
| 09:31:16 | 40 秒送达 | 当时只知道邮件，等满时晚 25 秒 | 0 股 | 0 股 |

原始送达不会被证明时间替换。每路的可用时点为该路获证、送达加所选等待两者中的较晚者。只有严格晚于可用时点的逐笔才有资格。09:31:16 取得的证明能用于事后查看，但该日没有第二笔可供评估。原账户从 09:30 生效，零延迟结果不读通知。

## 错误与复现

[登记](https://github.com/agtaguero/Stock/commit/c28f30d0e97ae2106354ad64970ae2e40268ad1f)时的实现先排除第 75 秒以后才获得的证明，再用剩余证明的最早送达秒加等待时间。它会把第 75 秒才获证的手机当成第 70 秒就可用。另一例是手机第 74 秒获证，邮件第 73 秒就绪。采用更早送达的手机会错误地提前三秒，成交量却可能看不出区别。

| 版本 | 项数 | 买入起点错误 | 其中买入误成交 | 卖出起点错误 | 其中卖出误成交 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 8e52a95 | 810 | 28 | 11 | 28 | 11 |
| [13d2d7e](https://github.com/agtaguero/Stock/commit/13d2d7eb5a5e566c80d6025b562f20aa48531161) | 810 | 0 | 0 | 0 | 0 |

每路九种输入，交叉 81 对、两天、五档。错误成交是起点错误的子集。只比较同一版本的记录。[独立核算](../../../tests/performance/print_receipts.py)逐秒查找等待和证明都满足的时刻，按分核对余额、费用、持股和冻结。用新库复现基线时，将该核算文件放入旧树的 `tests/performance/` 再运行，勿在个人数据目录试验。

```bash
.venv/bin/python -m tests.performance.print_receipts
.venv/bin/python -m pytest -q tests/simulation/test_print_receipts.py tests/simulation/test_p2_month.py tests/simulation/test_p2_cohort.py tests/following/test_p2_queue.py tests/following/test_p2_relay.py
pnpm exec vitest run apps/desktop/renderer/pilot/month.test.ts apps/desktop/renderer/pilot/printTiming.test.ts
```

[回执队列](../../../services/following/p2_queue.py)在一次查询中读取同路的送达与获证秒。月账在逐笔时封存起点，解冻直接沿用。结合隔离的手机 HTTP、邮件 SMTP 和投递状态通知，交叉检查失败重试、证明晚一秒、重复入账、重启、终止和更正。原始模拟月报与协议记录按原样复现。桌面端另做 405 次计时对照，买卖共用同一套时点，不把两次方向计作独立行情样本。

这组检查只说明纸面账本使用凭证的时序。服务受理不证明设备送达。虚构证明不代表本人已读。没有引入真实通道、账户、行情、模型调用或额外研究日。
