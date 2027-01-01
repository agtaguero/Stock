# 一只股票的千日历史对照

要看沪深个股更早的日、周、月 K 线，在桌面点 **查看真实行情 → 千日行情**。这个入口不需要注册、密钥或订阅。适合个人查看历史，不能据此确定今天盘中何时成交或触发模拟成交。

1. 输入 6 位股票代码，核对界面补出的交易所。**查询原价**只查一份历史，最多 1,000 行。日 K 可逐格核对，周 K 和月 K 只画完整期间。单独点**查询比例前复权**也能先看复权图。
2. 要知道同一日两种价格差多少，另点一次查询。两份记录都有后会转到**同日价格**。选开盘、最高、最低或收盘，查看全部、近 250 或近 60 个开市日。覆盖计数始终指全段。实线是原价，虚线是比例前复权，纵轴相同。价格相同会重叠，缺一侧时该线断开。
3. 点折线或拖动滑块。方向键前后一天，Home 和 End 到两端。**查看当天接口返回的四价**列出本机解析后的数值。原价须落在分位，比例复权是计算价，图上取六位小数。差额按显示舍入前的两值相减。缺行不给差额，也不推断停牌。
4. **请求与回执**列出各次条数、代码和口径的回显情况、请求、接收及校验时间。刷新失败仍保留上次通过检查的结果。换代码、清空或关闭就丢弃临时记录。查看过程中不会自动刷新。

开发版「[复权比例](ratio-breaks.md)」沿用同两次结果，按开市日核对前后两天。点「未比较」查缺行，按实施公告试算时不会发送金额。

## 为什么单独增加一个入口

[日线互核](../../market-quotes-p19.md#history)用两个服务核对少量**同口径原价**。[指数对照](../../market-quotes-p19.md#index)按相同历史起点比较相对变化。千日图只向**同一服务**查两种口径，方便核对精度和缺行。比例前复权随查询日可能变化，不能当成当日已经掌握的价格或公司行为凭证。股票代码和复权类型未获回显时，界面明确按请求标注。回显冲突会拒绝整次响应。

- 参照 [A股数据免费说明](https://ashareapi.com/docs/guides/free-a-share-data/)发出前复权日线 1,212 条请求时，[沪市](https://github.com/agtaguero/Stock/actions/runs/53059185047)与[深市](https://github.com/agtaguero/Stock/actions/runs/53059229471)固定样例分别只收到 30 条。保留短窗口检查，不假定能取得其余记录。
- 参照 [TickFlow 日线与复权定义](https://docs.tickflow.org/zh-Hans/sdk/python-quickstart)及[免费档范围](https://tickflow.org/pricing/)，从免注册历史地址请求 `period=1d`、`count=1000`，按次选 `adjust=none` 或 `forward`，未改用加减法复权。原价[沪](https://github.com/agtaguero/Stock/actions/runs/53059334991)、[深](https://github.com/agtaguero/Stock/actions/runs/53059384284)各返回 1,000 行，四价均符合分位。
- 首次[沪市复权检查](https://github.com/agtaguero/Stock/actions/runs/53059363503)失败。逐列核对后发现，不能把图上六位小数的显示精度用于拒收计算价。重新检查时，[沪](https://github.com/agtaguero/Stock/actions/runs/53059511161)、[深](https://github.com/agtaguero/Stock/actions/runs/53059484175)各 4,000 个值中分别有 3,784、3,740 个超过六位小数。单独保留前复权浮点数，仍核对正值、范围、高低关系、代码、日期与回显。未放宽原价、指数或本机资料库格式。

以上是抽查记录。实际可见条数和时效以回执为准，上市时间、停复牌或数据缺失都可能影响可见范围。一次点击只向 `free-api.tickflow.org/v1/klines` 发送一个代码及上述参数，服务方可见网络地址。与其他行情共用在途限制和每分钟五次的本机上限。尊重服务端冷却，拒绝跨站跳转，不附带账号凭据。长日线响应限 512 KiB，不写入资料库、通知、交易或模型。请勿分发真实行情。

## 日期与缺口

按北京时间，以最早一次**参与当前比较**的请求日为界。两份请求若跨午夜，前一天须等较早一侧也重新手查后才可纳入。日历以外的行和未结束的当日单列。首尾有值之间按计划开市日补空格，两边都没有记录的开市日也留空。部分周、月不补价。新日历只用于这张历史图，原有文件导入、当时可见核对和模拟规则保持原范围。

| 年份 | 上海证券交易所 | 深圳证券交易所 | 按通知扣除周末和休市后的开市日 |
| --- | --- | --- | ---: |
| 2022 | [休市安排](https://www.sse.com.cn/disclosure/dealinstruc/closed/c/c_20211220_5663057.shtml) | [休市安排](https://www.szse.cn/disclosure/notice/t20211220_590321.html) | 242 |
| 2023 | [休市安排](https://www.sse.com.cn/disclosure/dealinstruc/closed/c/c_20221227_5714459.shtml) | [休市安排](https://www.szse.cn/disclosure/notice/general/t20221227_598022.html) | 242 |
| 2024 | [休市安排](https://www.sse.com.cn/disclosure/dealinstruc/closed/c/c_20231226_5733941.shtml) | [休市安排](https://www.szse.cn/disclosure/notice/t20231226_605108.html) | 242 |

2025 至 2027 沿用[现有沪深日历与来源](../../market-quotes-p19.md#calendar)。这里计算开市安排，个股是否实际交易仍需另核。

## 复验

[宽窗对照](long-desk.png) · [窄窗 250 个开市日](long-compact.png) · [窄窗复权月 K](long-candles.png) · [已安装桌面的合成样例检查](https://github.com/agtaguero/Stock/actions/runs/53060930808/job/164305490771)。三个图都来自生成的测试序列，不含服务端行情。

[日历与类型](../../../packages/contracts/longHistory.ts) · [时点与对照](../../../apps/desktop/renderer/quotes/longHistory.ts) · [主进程](../../../apps/desktop/main/quotes.ts) · [固定样例](../../../tests/contracts/long-history.test.ts) · [安装版检查](../../../tests/platform/long-live.mjs)

```bash
pnpm exec vitest run tests/contracts/{long-history,history-comparison,quotes,adjusted,reference,candles}.test.ts
pnpm test:e2e tests/e2e/quotes.spec.ts --grep 千日行情
```

常规检查使用合成记录。1,001 个开市日，两种口径各漏一天且漏在不同位置。共同 999 天，各有 1 天只见单侧。另检验两侧都缺、同日重叠、跨午夜、清空、取消在途请求、窄窗价格轴与刷新失败保留。只有手动勾选 `sample_long` 才从安装版分两次查询固定样例，不截取真实图表，不输出价格。
