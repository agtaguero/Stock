# 交叉核对沪深历史日线

这项手动检查统计同一只股票在两个服务中有多少个共同日期，并逐日对照开盘、最高、最低和收盘值。

[2027-01-01 的量额对照](evidence/p19/day-activity.md)另列数值相等、换算试验、未比较的项目和金额差异范围。两家服务的上游和计量口径都需要继续确认。

另有[同一服务的两种历史价格](evidence/p19/long-history.md)。千条窗口使用一个代码和同一来源，不据此增加独立服务或有效观测天数。

<a id="desktop"></a>

## 桌面手查和安装核验

P1.9.1 在[日线互核](market-quotes-p19.md#history)中手动查询第二家。主进程只允许固定的 `https://free-api.tickflow.org/v1/klines`，传规范化单一代码和 `period=1d&count=30&adjust=none`。[官方客户端](https://github.com/tickflow-org/tickflow/blob/main/tickflow/client.py)和[日线字段](https://docs.tickflow.org/zh-hans/api-reference/k线数据/查询-k线数据)供核对请求。桌面不安装该 Python 客户端。请求不携带 Cookie、凭据或来源页，拒绝跳转。共用 12 秒超时和 128 KiB 上限。

- [沪市匿名结构检查](https://github.com/agtaguero/Stock/actions/runs/53014772907)这次使用 Node 直连。返回 30 项升序毫秒时间戳和等长数字四价，样例精确到分。未取得代码、调整方式回显或昨收列。因此界面显示按请求关联、按不复权请求。一次成功不能消除之前其他环境收到 403 的记录。
- [主进程](../apps/desktop/main/quotes.ts)校验时序、日期、价格精度与高低范围。有代码冲突、回显其他口径或遇到列长异常时停止。[逐日复核](../apps/desktop/renderer/quotes/basis.ts)检查两份资料的代码、请求先后、用途与来源。只计首查日前的记录。单侧日期、四价不一致和无法核对分开。
- [安装检查](../tests/platform/quote-live.mjs)在手动勾选 `sample_history` 时，从安装版先查原价再查 TickFlow。只记布尔结果和计数。日常推送使用[固定合成响应](../tests/contracts/reference.test.ts)。不向仓库上传真实行情、截图或数据库。两家相同也不计为独立盘中观察。

2027-01-01 上海时间，用[同一份 151ec13 安装包](https://github.com/agtaguero/Stock/actions/runs/53015344906)在 [Ubuntu 24.04 查沪市](https://github.com/agtaguero/Stock/actions/runs/53015344906/job/164155033344)，在 [Ubuntu 22.04 查深市](https://github.com/agtaguero/Stock/actions/runs/53015344906/job/164163566945)。两个样例各 30 个共同历史日、四价差异 0 日、单侧 0 日。原报价保持不变。两边的报价日期都早于查询日，有非今日提醒。各通过 95 项桌面检查，未保存价格或响应正文。该轮历史互核不能证明上游独立、同刻延迟或今天可成交。单侧和差异项用[合成输入](evidence/p19/patch.md)单独验证。

## 用开发脚本检查

在 [GitHub Actions](https://github.com/agtaguero/Stock/actions/workflows/quote-contract.yml) 选择 `main`，选沪市或深市的固定示例，勾选 `compare_history`，运行一次。也可以在项目根目录用 Python 3.12 单独准备核对环境，再选一个样例。不会改动观潮桌面依赖或安装包。

```bash
history_env=$(mktemp -d)
python3 -m venv "$history_env"
"$history_env/bin/python" -m pip install --only-binary :all: --require-hashes -r infrastructure/development/quote-deps.txt
```

```bash
"$history_env/bin/python" -I infrastructure/development/quote_history.py SH
"$history_env/bin/python" -I infrastructure/development/quote_history.py SZ
```

- SH 固定查 600667，SZ 固定查 000001。每次向两个服务各发一笔匿名 HTTPS 请求，先访问 TickFlow，失败即停。使用官方客户端 `TickFlow.free()`，限制为免注册地址，若环境已有 `TICKFLOW_API_KEY` 则停止。不用密钥，不跟随重定向，不自动重试，不输出单日数据。服务方能看到请求机器的 IP 和示例代码。
- [A股数据 API 的单股行情](https://ashareapi.com/docs/endpoints/quote/)最多返回 30 条日线，最新一行可能尚未收盘。遵守其[个人非商业研究条款](https://ashareapi.com/terms/)。遇到旧缓存、服务降级或异常数据，停止比对。
- [TickFlow 免注册服务](https://docs.tickflow.org/zh-Hans/sdk/python-quickstart)只查[历史日线](https://docs.tickflow.org/zh-hans/api-reference/k线数据/查询-k线数据)，指定 `period=1d`、`count=30`、`adjust=none`。服务[区分免注册服务器与注册套餐](https://tickflow.org/pricing/)。不调用其盘中或付费端点。

## 如何理解结果

[核对程序](../infrastructure/development/quote_history.py)按上海日期排除今日，按日期关联，不按行号配对。检查长度、顺序、重复日期、价格区间及回显代码。两边分别读取 `last` 和 `close`，比较客户端返回值的十进制表示，不舍入到分。成交量和成交额未计入比对。

| 输出 | 含义 |
| --- | --- |
| `commonDays` | 两边都有的已过去日期数。没有交集则停止。 |
| `quoteOnlyDays`、`historyOnlyDays` | 只出现在某一端查询窗口的日期数。窗口长度、更新日和停牌等因素均可能影响结果。 |
| `equalOhlcDays` | 四个价格逐项相等的共同日期数。 |
| `differences` | 每个字段不相等的天数。同一天多个字段不等会分别计入。 |

工作流成功表示完成了核对。遇到差异时会发出提示，仍需检查复权、除权除息、修订、停牌及数值精度。不能据此决定哪家正确，也不能证明上游彼此独立。此项不触发应用查询，不构成盘中双源核验，不改变模拟成交前提。

[离线测试](../tests/market/test_quote_history.py)仅使用合成材料，执行 `python3 -m unittest discover -s tests/market -p test_quote_history.py` 即可复测。

[客户端离线检查](../tests/market/check_quote_sdk.py)在上述独立环境中用合成 HTTP 响应核对实际发出的主机、代码、请求头和 403 处理。执行 `"$history_env/bin/python" -m unittest discover -s tests/market -p check_quote_sdk.py` 即可复测。

## 2026-12-31 的两次核对

在 [免注册客户端实测提交](https://github.com/agtaguero/Stock/commit/0233a34bffb6de6a913f9b52a3ab2cdf9c62c1c2) 上，各做一次手动核对。对当天的记录不作判断。只保留以下汇总。

| 固定样例与日志 | 共同日期 | 四价均相同 | 仅行情端 | 仅历史端 |
| --- | ---: | ---: | ---: | ---: |
| [600667.SH](https://github.com/agtaguero/Stock/actions/runs/52929204825) | 29 | 29 | 0 | 1 |
| [000001.SZ](https://github.com/agtaguero/Stock/actions/runs/52929267976) | 29 | 29 | 0 | 1 |

这两个样例的开、高、低和收盘价差异计数各为 0。历史端比对窗口各多一天，未将多出的日期计作价格差异。两组各 29 天不能视为 58 个不同交易日。未取得交易所逐笔时间或独立上游证明。

[此前使用标准库直接访问历史服务](https://github.com/agtaguero/Stock/actions/runs/52928368418)收到 HTTP 403，原因未确认。上表使用公开文档中的官方免费客户端，不携带账号或密钥。结果反映检查时的服务状态，不能保证其他时间和网络环境都能获取数据。该工具仅供开发核对，观潮桌面只访问用户选择查询的行情服务。

<a id="p19"></a>

## P1.9 · 2026-12-31 补查昨收与时刻

在[补充字段核对的版本](https://github.com/agtaguero/Stock/commit/87f60be)上，每个样例仍只向两个服务各发一笔请求。排除当日盘中记录，只在相同历史日期上统计。下表为两次手动运行的脱敏结果。

| 固定样例与日志 | 共同日期 | 四价均相同 | 仅行情端 | 仅历史端 | 历史端有效昨收 | 历史端缺昨收 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [600667.SH](https://github.com/agtaguero/Stock/actions/runs/52976281854) | 29 | 29 | 0 | 0 | 0 | 29 |
| [000001.SZ](https://github.com/agtaguero/Stock/actions/runs/52976286641) | 29 | 29 | 0 | 0 | 0 | 29 |

两次的 `quoteClockFieldDays`、`quoteStatusFieldDays`、`quotePrevCloseFieldDays` 均为 0。程序只计已列明的候选字段名和非空值。即使字段出现，仍须核查真实语义、单位、来源时钟和授权。历史端的 `timestamp` 只标日 K 所属日期。两次的 `historyPrevCloseInvalidDays` 和 `historyPriorRecordPairs` 都为 0，因此没有可比较的昨收对，不能据此认定昨收相同。与较早的两次结果相比，两侧窗口的独有日期数发生变化，原因未核实。

[TickFlow K 线文档](https://docs.tickflow.org/zh-hans/api-reference/k线数据/查询-k线数据)列有可选的 `prev_close`。程序先检查列长，非空数值须为正，空值、异常值和可比较的值分开计数。只有两边都存在且相同的前一条记录日期才会计入 `historyPriorRecordPairs`，并逐一比较它的行情收盘与本行历史端的昨收。遇除权除息或停牌需要另核基准。没有用上一条收盘填补缺失的昨收。

首次通过本轮核对的证据来自上表的 Actions。开发容器中未收到可校验的网络响应。不能把这两组手动样例计为正式盘中观察。参见[桌面行情依据与离线核对](market-quotes-p19.md)。
