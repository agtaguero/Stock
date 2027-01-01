# 看自己的五分钟原价

[首次 22.04 虚拟机检查](https://github.com/agtaguero/Stock/actions/runs/53056427094/job/164297728911)遗漏独立的 CSV 表头，界面测试未完成。已在 [274c8cc](https://github.com/agtaguero/Stock/commit/274c8cc3e89b53aea3e70f66f91db69de051a0d2) 补传表头，并在安装之前用普通用户读取来宾系统中的文件，和构建机逐字节比较。[修复后两套系统通过](https://github.com/agtaguero/Stock/actions/runs/53059843102)，其中 22.04 普通用户完成 118 项 X11、4 项 Wayland 和 7 项无 X11 的 Mutter 检查。

[Ubuntu 24.04 截图检查](https://github.com/agtaguero/Stock/actions/runs/53056722656/job/164291693673)中放入虚构行情，在[桌面](five-desk.png)与[窄窗](five-compact.png)核对缺段、时间轴和滚动后的关闭入口。

[下载手机与电脑通用的离线查看器](five-minute.html) · [下载只有表头的 CSV](five-minute-template.csv)

桌面进入「查看真实行情 → 本机五分钟线」。未查询股票也能打开。手机上把 HTML 保存到本机，用允许本地脚本的浏览器打开。点「选择五分钟 CSV」读取一只股票。先去掉账户、持仓、委托、凭据等无关列。只处理有权使用的文件，数据留在当前页面，清空或关闭即释放本次内容。

**不能把匿名报价的刷新频率理解为五分钟 K 线。** [A股数据公开档](https://ashareapi.com/docs/guides/free-a-share-data/)的个股快照没有免费分钟序列，[TickFlow 免费服务](https://docs.tickflow.org/zh-Hans/sdk/python-quickstart)也没有分钟行情。这里只用本人手选的文件，不申请账户、不登录取数、不自动补行。

## 读一张图

1. 「查看虚构样例」有 186 行。选 2026-03-25，下午第一段 13:05 缺失。当日只收 42 / 48 段，文件股数和金额仅合计已有行。点图、滑动刻度条或按方向键查看原行号、四价、股数和金额。展开明细可逐行核对。
2. 3 月 24 日整日缺失。没有用前一天的收盘补价，也不能认定停牌。3 月 26 日明确有 1 段零成交。零股行只显示原记录，图中空圈标示该段，它不参与成交价格范围。低价到高价按文件成交段计算，成交股数刻度按最大单段缩写，精确值见明细。
3. 真实文件用本机开始读取时的上海时间判断，上午结束时刻从 09:35 到 11:30，下午从 13:05 到 15:00，各 24 格。午休不算缺失。只统计文件首尾日期之间的已核对开市日。今日未到的时段单列，看图过程中不会自动移动截止时刻。需要更新时重新选择文件。
4. 若在桌面已手动查股，仅对同代码、早于原价查询日、48 段均有成交的交易日合成开、高、低、收。同一股票也可能有缓存、来源口径和版本差异。只列差额所在项与两组价格，不改写在线记录。虚构样例和独立 HTML 不比较在线报价。

## 文件要求

表头沿用 [BaoStock 分钟线字段](https://baostock.com/mainContent?file=pythonAPI.md)。请在导出端确认是 **5 分钟、区间结束标记、不复权**。这里将整点对齐作为本查看器的输入约定，不从稀疏时刻推断交易所状态或数据商质量。

| 字段 | 单位与约束 |
|---|---|
| date、time | 日期如 2026-03-27，结束时刻如 20260327093500000。年月日一致，秒和毫秒为零 |
| code、adjustflag | 代码如 sh.600667 或 sz.000001，保留前导零，原价标记 3 |
| open、high、low、close | 正数，单位元，最多四位小数，开收在高低之间 |
| volume、amount | 本段成交股数为非负整数，成交额单位元，最多四位小数。金额未知保留空列，合计也显示缺项 |

单个 UTF-8 CSV 最多 4 MiB、12,000 行数据，首尾最多 250 个已核对的开市日。当前日历为 2025 至 2027 年。接受乱序，保留文件行号。出现同日重复区间、其他股票、未结束时段、额外列或量价矛盾会拒绝整份文件。新文件载入失败时不保留旧图。每 256 行允许取消，晚到的结果不能覆盖后选文件。

例如 48 段都在 10.00 到 10.20 元成交，合成当日收盘为 10.1001 元，在线记录为 10.10 元。界面保留四位小数的差别。来源的分钟区间戳不能证明单次成交时刻、来源发布时间、送达时间或独立性。这里不增加[五日时效观察](../p2/freshness.md)的天数，也不触发模型、提醒、模拟撮合或实盘。

## 复验

[窄屏缺段](five-gap-390.png) · [窄屏完整日](five-light-390.png) · [深色宽屏](five-dark-1366.png)。Ubuntu 虚拟机在断网浏览器中以本地文件打开，两种主题各 5 种宽度。清除、错误换表和重载均不保留之前的读数。只演练合成文件，未在实体手机验收。

[解析和合成](../../../apps/desktop/renderer/quotes/fiveMinute.ts) · [本机显示](../../../apps/desktop/renderer/quotes/fivePanel.ts) · [文件测试](../../../tests/contracts/five-minute.test.ts) · [离线打开检查](https://github.com/agtaguero/Stock/actions/runs/53056425670) · [安装版检查](https://github.com/agtaguero/Stock/actions/runs/53059843102)

```sh
pnpm exec vitest run tests/contracts/five-minute.test.ts tests/contracts/daily-proof.test.ts
node infrastructure/development/five-page.mjs --check
CHROMIUM_BIN="$(command -v google-chrome)" node tests/platform/p19-five.mjs
pnpm test:e2e tests/e2e/quotes.spec.ts --grep 本机对照
```
