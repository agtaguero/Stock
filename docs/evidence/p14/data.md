# 本地 A 股日线导入与复核

**2026-12-29** · [解析器](../../../services/market/imports.py) · [休市日历](../../../services/market/import_calendar.py) · [文件测试](../../../tests/market/test_imports.py) · [日期测试](../../../tests/market/test_import_calendar.py) · [数据来源与预算](../../market-sourcing-p1.md)

支持用户有权在本机查看的日线导出文件。解析器接收字节，不访问网络、不读取账户或凭据，也不把导入结果写入演示历史。文件只能证明它包含哪些数字。供应商授权、证券实际上市区间、公司行为、实时行情、研究用途与模型外发资格仍需独立验证。

## 在桌面核对一份日线

随包附[五个合成文件和空表头](examples/README.md)，可在独立临时库复现。真实导出文件与原始供应商数据不随包提供。

1. 在个人库选择「导入本机日线」或左下「本机历史日线」，也可以在主窗口打开「数据中心 → 本机接入」。选择文件后先看日期、单位、更正项和缺口，确认保存才会写入。本机预览票据 10 分钟过期。关闭预览或丢弃文件不会产生版本。
2. 使用「本版本代码或简称」查找。主窗口非回看状态还可按 `Ctrl K` 输入六位代码或带后缀的完整代码，主动选择「在本机历史日线查找」。没有找到时可以换版本。完整代码只查证券字段，即使别的简称含有同样的代码也不会串股。
3. 选择「截至交易日」。日期包含当天。没有该日记录时明确提示，只显示不晚于它的行情。这里筛的是价格日期，选项中的简称和总日数仍属整个文件版本。切换版本时保留代码与截止日，不能视为当时已经获知这份文件。
4. 日线默认显示最近 80 根，每页至多 240 个交易日。点击或用方向键选日，Home / End 跳本页两端，滚轮以指针所在日缩放，拖动平移。「展开图表」保留原视野。金点表示选定版本实际改过的行，读数下方标明该行最后写入的版本。
5. 有第二版后，展开「核对另一版本或来源」。选择另一版，点「核对本页」。以当前证券和本页日期为准，对照七个已换算的整数值，逐项列出收盘差一分、前收缺失等情形。「定位下一处待核」可依次查看，所有操作只读。

核对只取对照版截至主页面最后一天的 240 条记录，不计只出现在对照版的日期。两版均缺同一项仍算缺项，有数值差异时按差异日计，并在表中保留缺项。早于对照页且还有更早数据的日期单列「超出对照页」。不拿相邻日补值，也不自动选主源。文件来源是导入格式，不能据此断言具有两个独立上游。

## 准备一份文件

推荐 UTF-8 的逗号分隔文本，也接受带 BOM 的 UTF-8 和 GB18030。每个文件不超过 4 MiB，去重前不超过 20,000 条数据。CSV 一行一条，每行最多 2,048 个字符。每个单元格最多 64 个字符。表头可调换顺序，请删除行号、空列、空行、额外列和任何凭据。

使用下面的规范表头。`name`、`amount_yuan`、`pre_close`、`adjustment` 可以整列省略。

```csv
exchange,code,name,trade_date,open,high,low,close,volume_shares,amount_yuan,pre_close,adjustment
```

- `exchange` 为 `SH`、`SZ` 或 `BJ`。`code` 须保留六位数字和前导零。日期可写为 `YYYY-MM-DD` 或 `YYYYMMDD`。
- 价格、前收和金额均填人民币元。成交量填股。十进制数不带千分位、指数或单位。名称最多 32 字，接受中英文、数字和常用简称符号，缺失时不借用其他行的名称。
- 只导入原始日线。显式提供 `adjustment` 时，每行都应写 `raw` 或「不复权」。缺列时标记「文件未声明复权口径」，只允许预览。请勿混用前复权和后复权，也不要给未知口径补上不复权标签。
- 成交额和前收可以留空，空值与零分开。缺成交额时无法靠量价反算验证单位。前收可能已按除权规则调整，缺失时不拿相邻收盘价代替。

### 也可直接读取以下导出格式

| 文件 | 识别和换算 | 使用限制 |
| --- | --- | --- |
| [Tushare daily CSV](https://tushare.pro/document/2?doc_id=27) | `ts_code` 形如 `000001.SZ`，`trade_date` 记录交易日，另须有 `open,high,low,close,vol`。每手换 100 股，每千元换 100,000 分 | `pre_close` 保留来源前收。`amount` 可选。`change,pct_chg,ah_vol,ah_amount` 可保留在文件，在预览中忽略。单独的盘后固定价格交易量额不合并 |
| [Tushare HTTP 响应 JSON](https://tushare.pro/document/1?doc_id=40) | 只读成功响应。`code` 为整数 0，`data.fields` 与 `data.items` 逐列对应。与 daily CSV 使用相同规则 | 不导入请求体。拒绝重复键或未取全的分页。按 daily 格式识别的文件没有独立复权证明 |
| [BaoStock 日线 CSV](https://www.baostock.com/mainContent?file=stockKData.md) | `date,code,open,high,low,close,volume,adjustflag,tradestatus` 为必需列。代码形如 `sh.600000`，仅支持沪深。股和元直接换算。`preclose,amount` 可选 | 必须为 `adjustflag=3`。交易状态 0 且量价符合停牌条件时仅计入跳过数。状态 1 需要正成交量。允许保留标准日线附加指标，解析器不将这些指标写入行情 |

## 导入时的检查

1. 先检查文件上限、编码、列名与记录宽度。错误只返回行号及原因，不回显文件名、原文或上游错误消息。单条错误会阻止整次导入。
2. 交易所和代码共同确定文件中的标的。[上海](https://star.sse.com.cn/aboutus/sseintroduction/introduction/)和[深圳](https://www.szse.cn/English/about/milestones/)开市以前的记录不收。筛查[沪市 A 股号段](https://www.sse.com.cn/lawandrules/guide2025/stock/fxcxyw/zn/c/c_20210210_10797370.shtml)、[深市主板](https://www.szse.cn/marketServices/technicalservice/doc/P020241212550140892927.pdf#page=1)和[创业板](https://www.szse.cn/marketServices/technicalservice/doc/P020240510623040090566.pdf#page=4)的证券代码。`000001.SH` 不能用作 `000001.SZ` 的个股数据。代码检查不替代证券名录核对。
3. [北交所开市](https://www.bse.cn/company/introduce.html)以前的记录不能标作北交所上市日线。旧号段 [430、83、87](https://www.csrc.gov.cn/shanxi/c106408/c7504957/content.shtml) 仅到 2025-10-09 [统一换码](https://www.bse.cn/important_news/200026735.html)前有效。[920 号段](https://www.bse.cn/jygl_list/200021626.html)自 2024-04-22 启用。新旧代码分开，不擅自拼接同一家公司历史。
4. 用接收时刻检查日期。当日北京时间 14:59:59 拒绝当日日线，15:00:00 起允许校验。文件不能指定接收或可用时刻。收盘后仍有可能得到未最终确认的导出，预览不证明供应商已完成入库。
5. 只接受可无损换算成整数分、股且能安全传给桌面的数值。必须满足最低价不高于开收价格、最高价不低于开收价格、成交额在日内最低至最高价乘成交股数的范围内。精度不足或单位无法核对的冲突不靠四舍五入修复。
6. 同一标的同日的规范化行相同则去重，冲突则拒绝，先核对再另批导入。保留原文件 SHA-256 供本机比对。修订的实际可见时间由后台提交时记录，不能倒填到交易日。
7. 排序后只计算同一标的两条记录之间的日历缺口。停牌标记解释其所在日期，不生成虚构 K 线。若同一来源已保存该证券同日的成交，后续文件却标记停牌，整批拒绝，原记录保持不动。不同来源不相互覆盖。没有停牌证据的缺口保持缺失，不用前值补齐。证券生效之前、终止之后或文件两端以外的缺口无法从文件推断。

## 独立核对

| 公开资料 | 文档样本 | 本地检查结果 |
| --- | --- | --- |
| [Tushare 日线数据示例](https://tushare.pro/document/2?doc_id=27) | `000001.SZ`，2018-07-05 至 2018-07-18，共 10 条 | 10 条都含零股，换算后全部为整数股。倒序恢复为正序。有 1 处前收和前一交易日收盘不同，保留文件原值并提示。将同组数值按响应协议重新排成 JSON 后结果一致 |
| [BaoStock 日线示例](https://www.baostock.com/mainContent?file=stockKData.md) | `600000.SH`，2017-07-03 至 2017-07-07，共 5 条 | 5 条均识别为未复权、正常交易。保留每日的原始成交股数和金额 |

复核只使用官网说明页公开的样本行。先按原字段顺序构造内存 CSV，再独立用 Python `Decimal` 读取原文中的开、高、低、收、前收、量、额，按各自单位乘精确倍率。按交易日逐项核对，15 行共 105 个数值均相符。JSON 检查用本地重组的响应。未请求行情服务，未保留原始样本文件，仓库测试只使用合成数字。这次核对不能计入五个交易日的真实行情观察。

在 4 核配额的 Linux 云端环境中，用 5,000 个合成代码各四条数据检查上限。四个日期为 2005-01-04、2026-12-28、2026-12-29 和 2026-01-05，按代码逆序排列。每种格式各以一个新 Python 3.12 进程运行一次。计时从 `parse_daily` 开始到返回，峰值 RSS 包含解释器和样本生成。结果仅反映此次校验，不含网络、存储或绘图。

| 20,000 行输入 | 文件字节 | 解析时间 | 峰值 RSS |
| --- | ---: | ---: | ---: |
| 规范 CSV | 1,420,092 | 377 ms | 34.95 MiB |
| Tushare JSON | 1,660,152 | 302 ms | 41.39 MiB |

重跑固定样例、金额换算、异常输入、停牌、错序、重投和日历边界测试，在仓库根目录执行以下命令。

```bash
.venv/bin/python -m pytest -q tests/market/test_imports.py tests/market/test_import_calendar.py
```

## 保存后能否逐项还原

[独立测试](../../../tests/integration/test_daily_series.py)覆盖 5,000 个合成标的各 4 条日线、超限整批拒绝、倒序重投、35 个版本跨页、481 根日线按 240＋240＋1 翻页、同代码跨来源隔离，以及填补缺口时只改前收。原始 CSV 调换字段顺序后改用 Tushare JSON 再次导入，也不能覆盖后续更正。同一来源先有成交再收到停牌记录时，验证该批其他新交易日未写入。

桌面本机服务的 HTTP 测试检查整数边界。`2⁵³ − 1` 分和同样数量的股在 SQLite 与 JSON 往返后仍为整数，超出一单位则拒绝。空前收与空金额回读仍为空。该项不测桌面小数格式化。

[复验程序](../../../tests/performance/import_history.py)在临时目录启动空库，生成 80 个标的各 250 个日线点。每个文件均为 20,000 行。用不同前收生成多个完整版本，最后再只改每个标的第 10、11 和 250 个点，覆盖翻页边界。把原始文件按倒序重投应识别为首版，不应产生保存票据。关闭并重新打开资料库，分别读取首版、最后一个全量改价版本与最终版本。

```bash
.venv/bin/python -m pytest -q tests/integration/test_daily_series.py
.venv/bin/python -m tests.performance.import_history
.venv/bin/python -m tests.performance.import_history --full-editions 12
```

2026-12-29 使用 [d5d775f 的本地历史服务](https://github.com/agtaguero/Stock/commit/d5d775fca7787347734ae1111d74d8c7ebaa055a)，在 Linux 云端以 Python 3.12.16、SQLite 3.53.1 分别运行两种规模。每版按确切代码查询 80 个标的，每个标的取 240 和 10 点两页。每页计时包含服务查询和 JSON 编码，排除独立逐项比对、HTTP 传输及桌面绘制。P95 取 160 个观测值从小到大第 152 个。

| 留存的日线版本行 | 抽读版本 | 每页 P95，依次对应左列各版 | 最后 240 条更正的提交时间 |
| ---: | --- | --- | ---: |
| 40,240 | 1、2、3 | 12.616、19.356、19.032 ms | 2.967 ms |
| 240,240 | 1、12、13 | 28.045、48.576、47.653 ms | 3.913 ms |

每次运行均逐项核对 480 页、60,000 个日线点和 20,240 个更正前值。校验依据是生成数据时的整数公式。日期、证券、修订号、名称、价格、量额与前收全部一致。两次测量使用相同输入规模和不同留存版本数，运行时主机负载没有固定，不能据此承诺实机性能。

### 完整代码查询优化

[023b54c](https://github.com/agtaguero/Stock/commit/023b54c4e126cd49e71ce541c409f1930599dfbe) 将完整代码条件提前到按交易日取最新版本之前，复用来源、代码、日期和版本组成的主键。普通简称仍支持模糊搜索。按同一脚本重跑 240,240 行，读取版本 1、12、13 的单页 P95 分别为 **3.098、5.104、3.645 ms**。各 160 页，最慢一页 32.084 ms。60,000 个日线点和 20,240 个更正前值均逐项一致。最后 240 条变更提交耗时 2.987 ms。每页时间包含查询和 JSON 编码，未计入 IPC 或屏幕绘制。

[桌面回归](../../../tests/e2e/local.spec.ts) 另用两份合成文件核对四个交易日。一天全部相符，一天没有对应记录，一天缺前收，一天收盘差一分。核对后版本数仍为二，切换记录时清空旧对照，426 像素宽度下滚动保留在数据表内。

## 日历范围与出处

导入日历覆盖 2005 至 2027 年，依据下列公告核对。各年开市日期按工作日扣除交易所宣布的休市日计算，调休周末仍休市。另核对北交所的 [2025](https://www.bse.cn/important_news/200024437.html) 和 [2026](https://www.bse.cn/important_news/200027428.html) 年安排。2027 年记录采用已公布的计划，临时调整需要另行更新。范围外遇周末拒绝，其他日期只提示待核，不计未确认区间的缺口。原有演示样本仍取自 2025 至 2026 年。P2 开发分支的合成研究共用导入日历的 2025 至 2027 年部分，与手动行情面板同范围。跨年后的首个开市日是 2027 年 1 月 4 日。超出该范围时，演练不会按工作日推测下一个交易日。

| 覆盖年份 | 核对的年度通知 |
| --- | --- |
| 2005–2007 | [2005](https://finance.sina.cn/sa/2004-12-24/detail-ikknscsi1799419.d.html) · [2006](https://finance.sina.cn/sa/2005-12-24/detail-ikknscsi2972137.d.html) · [2007](https://fsou.com/html/text/chl/1373/137359.html) 均为上交所通知的转载 |
| 2008–2012 | [2008](https://www.szse.cn/disclosure/notice/t20071225_499949.html) · [2009](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20150912_3988267.shtml) · [2010](https://www.szse.cn/disclosure/notice/t20091223_500314.html) · [2011](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20150912_3988440.shtml) · [2012](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20150912_3988508.shtml) |
| 2013–2017 | [2013](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20150912_3988635.shtml) · [2014](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20150912_3988725.shtml) · [2015](https://www.szse.cn/disclosure/notice/general/t20141224_501340.html) · [2016](https://www.sse.com.cn/disclosure/announcement/general/c/c_20151224_4027676.shtml) · [2017](https://www.sse.com.cn/disclosure/announcement/general/c/c_20161222_4218613.shtml) |
| 2018–2022 | [2018](https://www.szse.cn/disclosure/notice/general/t20171222_502255.html) · [2019](https://www.szse.cn/disclosure/notice/general/t20181220_563695.html) · [2020](https://www.szse.cn/disclosure/notice/general/t20191220_572766.html) · [2021](https://www.szse.cn/disclosure/notice/general/t20201224_583950.html) · [2022](https://www.sse.com.cn/disclosure/dealinstruc/closed/c/c_20211220_5663057.shtml) |
| 2023–2027 | [2023](https://www.sse.com.cn/disclosure/dealinstruc/closed/c/c_20221227_5714459.shtml) · [2024](https://www.szse.cn/disclosure/notice/t20231226_605108.html) · [2025](https://investor.szse.cn/disclosure/notice/general/t20241223_611283.html) · [2026](https://www.szse.cn/disclosure/notice/t20251222_618087.html) · [2027 沪](https://www.sse.com.cn/disclosure/dealinstruc/closed/c/c_20261224_10842072.shtml) · [深](https://www.szse.cn/disclosure/notice/general/t20261223_624535.html) · [北](https://www.bse.cn/important_news/200030305.html) |

另计 [2015 年 9 月纪念日休市](https://www.sse.com.cn/disclosure/dealinstruc/closed/list/c/c_20160104_3979337.shtml)、[2019 年劳动节调整](https://www.sse.com.cn/disclosure/announcement/general/c/c_20190418_4771364.shtml)和 [2020 年春节延长](https://www.szse.cn/disclosure/notice/general/t20200127_573917.html)。跨年元旦按实际日期分配，包括 2007-12-31 和 2018-12-31。日历只用于筛查本地日线，无法证明单只证券在特定日期有交易。
