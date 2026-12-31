# 观潮 P1.9 · 行情依据与历史时点

2026-12-31 · [个人研究计划](team-following.md) · [历史双源核对](market-history-check.md) · [盘中比测要求](checks-1.0.0.md#live)

**可用范围**　沪深行情仍限本人手动查看。桌面增加「行情依据」，可核对交易日、前一交易日、上条收盘、复权说明和本机时钟。两组匿名样例都缺少可核实的成交时刻、交易所昨收基准和个股状态。五日盘中比测仍为 **0/5**。查询不触发提醒、模型、模拟撮合、账户更新或自动归档。

## 打开「行情依据」

在主窗口点「查看真实行情」，输入 `600667.SH` 或 `000001.SZ` 后手动查询。展开报价下方的「行情依据」。查询每次只向固定端点发送一个代码，不携带凭据，不跟随跳转。本机收藏只存代码。关闭面板清空本次查看的报价。限流、超时和隐私约束沿用 [P1.8 查询路径](market-quotes-p18.md)。

| 项目 | 显示和判断依据 |
| --- | --- |
| 标的 | 区分响应回显市场和代码、只回显代码、按本次请求关联。响应里有冲突的代码就拒绝。代码或示例名称均不能证明该股当日正常交易。 |
| 行情时点 | [单股接口](https://ashareapi.com/docs/endpoints/quote/)只给日线日期。匿名档约五分钟刷新，盘中最新一根可能继续变化。分开发起查询、收到完整正文、通过校验三个本机时间。三者倒序时停止更新。服务方的缓存秒数从取数完成时起算，无法据此算出成交到桌面的延迟。[服务方时效说明](https://ashareapi.com/wiki/freshness/) |
| 价格和单位 | [单股查询指南](https://ashareapi.com/docs/guides/quote-realtime-price/)标注 `/v1/quote` 为原始价，`/v1/kline` 为前复权。客户端只读前者，未独立验证公司行为。价格按元读取，沪深 A 股需能精确表示到分，成交量为手、成交额为元、换手率为百分数。额外复权标记需重新核对接口后再接收。 |
| 前收 | 只有上条恰为日历前一交易日时，才显示与该日收盘记录相比的价差。记录不连续或无法确认前一交易日时不算。保留交易所昨收基准为空。除权除息日的即时行情前收可以是参考价，上市首日也有例外。见[上交所交易规则](https://www.sse.com.cn/lawandrules/sselawsrules2025/stocks/exchange/c/c_20260424_10816482.shtml)与[深交所交易规则](https://docs.static.szse.cn/www/lawrules/rule/trade/current/W020260424690713155663.pdf#page=30)。 |
| 状态和缺口 | 按首尾记录间的已知开市日计数，缺行不补值。休市、缺行、无量与个股停牌分开。日期早于今天也可能只是周末或假期。桌面覆盖[2025](https://investor.szse.cn/disclosure/notice/general/t20241223_611283.html)、[2026](https://www.szse.cn/disclosure/notice/t20251222_618087.html)、[2027 沪](https://www.sse.com.cn/disclosure/dealinstruc/closed/c/c_20261224_10842072.shtml)及[深](https://www.szse.cn/disclosure/notice/general/t20261223_624535.html)已公布的休市安排。范围外仅排除周末，对未核实的区间不给缺口数量。临时调整需另行更新。 |

[主进程检查](../apps/desktop/main/quotes.ts)和[桌面协议](../packages/contracts/online.ts)只输出允许的字段。即使上游新增同名属性，事件时刻、发布时刻、昨收基准仍为空，个股状态仍为未知。按[服务条款第六节](https://ashareapi.com/terms/)限定个人非商业使用，不发布行情回包或截图。潜在的持续采集、第三方展示与模型外发须另行核实数据权益。

[TickFlow 免注册服务](https://docs.tickflow.org/zh-Hans/sdk/python-quickstart)供开发者手动核对历史日线，官方[套餐说明](https://tickflow.org/pricing/)将免注册服务与需要注册的实时档分开。两次[手动实测](market-history-check.md#p19)均有 29 个共同历史日，四价一致，历史端没有可用的 `prev_close`。日 K 的时间戳只能标出所属日期。两家服务的上游独立性尚未证实。桌面没有新增第二个行情连接。

还核对了 [Miao API 的使用说明](https://api.miao.club/about)。其代码开源，第三方数据须另查原站条款。未核实证券行情的上游权限和时间定义，未调用。对[旧版网页来源和其他候选](market-data-1.0.0.md#sources)也未增加轮询。上交所交易规则第 5.1.3 条要求依许可使用和传播交易信息，不能仅凭网页可访问就开放市场级实时分发。

## 离线核对自己的行情导出

主窗口打开「沪深真实行情」，展开「核对行情文件」。不用查询股票就可以单独操作。选择「查看 CSV 模板和字段说明」再点「全选模板」，按 Ctrl + C 复制。用本人有权使用的行情替换合成记录，另存为 CSV 后点「选择行情文件」。只接受纯行情表，勿提供券商凭据、个人账户、委托、持仓、姓名或路径等列。

[仓库模板](../apps/desktop/renderer/quotes/quote-template.csv)含两条合成记录，专供复测格式。第一条从成交至原采集端可用相隔 345.001 毫秒。第二条缺少成交时刻、昨收基准，个股状态未知。选择模板后应有一行字段齐全、一行待核。展开「查看问题行号」，三项问题都指向第 3 行。该模板没有连接券商，也没有提供真实股票价格。

[桌面面板](../apps/desktop/renderer/quotes/FileEvidence.tsx)仅将所选字节交给本机后台，文件名和查询代码不随文件发送。独立远端服务与副窗口拒绝该请求。文件不会生成本机日线版本，不会改变在线报价。清除、重新选择或收起面板会撤下原报告。核对完成仅表示处理完成，不授予提醒、模型或模拟撮合权限。

源码环境也可在项目目录使用 Python 3.12 从标准输入运行[同一核对程序](../services/market/quote_evidence.py)。程序不请求网络，不写数据库，输出本机文件接收与核对时间、汇总数量、最多六条问题行号和原因、字段完整行的最大声明延迟。

```bash
python -m services.market.quote_evidence < apps/desktop/renderer/quotes/quote-template.csv
```

- 每个文件至多 4 MiB、20,000 行数据。接受 UTF-8、带 BOM 的 UTF-8 及 GB18030。列顺序可变，列名必须齐全。来源标记为 `SRC` 加两至四位数字。相同供应方请保持同一标记。标记数量无法证明独立来源数量。
- `trade_date` 为上海交易日。`event_at` 是该笔价格对应的实际成交时刻，`published_at` 是上游发布时间，`received_at` 是原采集端收到的时刻，`available_at` 是该采集端处理完毕的时刻。按 ISO 8601 填到秒，可附至多六位小数，时区须为 `+08:00` 或 `Z`。未知值留空。文件中的四个时刻均为来源自述，绝不能回填成观潮当时已知。
- `last_fen` 和 `pre_close_fen` 为正整数分。缺失留空。前收取供应方的昨收基准。`status` 支持 `trading`、`halted`、`unknown` 或空白。复权列支持 `raw`、`qfq`、`hfq`、`unknown` 或空白。只有明确原始价和交易状态齐备才可能计入完整行。
- 仅筛查 2025 至 2027 年沪深 A 股常规竞价成交时刻。开盘、收盘匹配分别检查 09:25 与 15:00，连续竞价检查 09:30 至 11:30、13:00 至 14:57 前。集合竞价参考价和盘后固定价格记录均不纳入。即使通过时段筛查，也未核实该证券的真实成交或停牌状态。
- 事件与交易日冲突、时间倒置、未来日期或额外列导致整份文件拒绝。迟到的旧事件、同一来源和证券的同刻记录、缺字段、停牌、非原始价分别计数，不用行号推断先后。`complete_rows` 只统计未触发这些问题的行。`max_reported_delay_us` 取这些行中原采集端可用时刻减事件时刻的最大值，单位微秒。若无完整行则为空。没有独立时钟校验、市场深度或流动性证明。

## 冻结本地历史和样本顺序

[历史快照](../services/market/point_in_time.py)供本地程序只读复算。传入已有的本机 `Store`、来源、带市场的代码、首尾日期和带时区的截止时刻。若要复现已经封存的结果，同时传入原版本上限。

```python
from datetime import date, datetime
from services.market.point_in_time import history_as_of

snapshot = history_as_of(
    store, source="csv", symbol="000001.SZ",
    start=date(2026, 2, 13), end=date(2026, 2, 25),
    as_of=datetime.fromisoformat("2026-03-02T16:00:00+08:00"),
)
```

- 先取截至该时刻已经记录的同来源版本上限，再逐日选取不超过上限的最新版。按上海时间核对本机文件接收、校验和保存顺序。相同保存时刻可用版本号区分。更正前收或回填缺口不会改写早期快照。未保存的预览和别的来源均不进入结果。
- `points` 给出价格、股数、金额、前收、文件摘要、所属版本与时钟。`gaps` 覆盖所选范围内未返回的开市日。使用[导入日历](evidence/p14/data.md)，限 2005 至 2027 年。当天收盘前不接受当日终值。文件提交时刻仅代表本机保存记录，无法证明原始披露、成交或独立时钟顺序。导入表只保留停牌总数，不能据此逐日还原停牌。唯有 BaoStock 已保存的交易行具有明确的文件状态标记。
- `digest` 将查询条件、版本、行值、来源回执和缺口绑定在一起，供本机逐次核对。摘要随截止时点变化，不证明来源获许可。本机复算不授权远程调用，不将文件交给模型。
- [并列样本检查](../services/market/sample_selection.py)独立使用合成样例。按截止时刻可见的最高版次冻结稳定身份，显式退出不再参与。分数降序，同分按稳定身份升序，封存后才分配临时编号。按[验收 2.3](checks-1.0.0.md#teams)用 250 只样本、50 只并列取前 40，10 轮重排行序及匿名编号后候选不变。等权基准始终覆盖 250 只，每只权重 1/250。本地匿名视图只含编号与分数，没有发送动作。独立复核另用 SQLite 窗口排序检查负分、退出及截止时刻前后一微秒的修订，结果一致。

## 离线复验

```bash
.venv/bin/python -m pytest -q tests/market/test_quote_evidence.py tests/market/test_point_in_time.py tests/market/test_sample_selection.py tests/market/test_quote_history.py
pnpm test tests/contracts/quotes.test.ts tests/contracts/quote-file.test.ts
pnpm build
pnpm test:e2e tests/e2e/quotes.spec.ts tests/e2e/local.spec.ts
```

2026-12-31 在 Linux 隔离环境复测。54 项 Python 文件与时点检查、24 项桌面报价及文件协议、15 项 Electron 行情和本地资料场景通过。包括折叠信息的键盘操作、深色大字、缺行不计算价差、模型请求隔离、查询失败后保留上次报价、文件检查失败后撤下旧报告。联网核对单独手动运行，保护措施与汇总见[历史检查](market-history-check.md#p19)。

容量检查使用合成数据。在一个 Python 3.12 进程中以一毫秒间隔生成 20,000 行、3,380,116 字节的单股文件。计时只覆盖 `inspect_quotes`，一次约 0.96 秒，进程峰值 RSS 48,880 KiB。第 20,001 行被拒绝。在另一进程中预先写入 2005-01-01 至 2026-12-29 的 5,341 根合成日线，指定一个来源和一只股票，按保存时间读取全部可见版本，一次约 0.12 秒，另算摘要约 0.16 秒。两个测试均含本机环境噪声，不能推算盘中时延或稳定吞吐量。
