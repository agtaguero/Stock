# 交叉核对沪深历史日线

这项手动检查回答一个问题。对同一只股票，两个服务在共同覆盖的历史日期上返回的开盘、最高、最低和收盘值有多少天相同。

## 如何检查

在 [GitHub Actions](https://github.com/agtaguero/Stock/actions/workflows/quote-contract.yml) 选择 `main`，选沪市或深市的固定示例，勾选 `compare_history`，运行一次。也可以在项目根目录用 Python 3.12 执行下面的其中一行。

```bash
python3 infrastructure/development/quote_history.py SH
python3 infrastructure/development/quote_history.py SZ
```

- SH 固定查 600667，SZ 固定查 000001。每次向两个服务各发一笔匿名 HTTPS 请求，首个服务失败即停。不用密钥，不跟随重定向，不自动重试，不输出单日数据。服务方能看到请求机器的 IP 和示例代码。
- [A股数据 API 的单股行情](https://ashareapi.com/docs/endpoints/quote/)最多返回 30 条日线，最新一行可能尚未收盘。遵守其[个人非商业研究条款](https://ashareapi.com/terms/)。遇到旧缓存、服务降级或异常数据，停止比对。
- [TickFlow 免注册服务](https://docs.tickflow.org/zh-Hans/sdk/python-quickstart)只查[历史日线](https://docs.tickflow.org/zh-hans/api-reference/k线数据/查询-k线数据)，指定 `period=1d`、`count=30`、`adjust=none`。服务[区分免注册服务器与注册套餐](https://tickflow.org/pricing/)。不调用其盘中或付费端点。

## 如何理解结果

[核对程序](../infrastructure/development/quote_history.py)按上海日期排除今日，按日期关联，不按行号配对。检查长度、顺序、重复日期、价格区间及回显代码。两边分别读取 `last` 和 `close`，精确比较十进制数，不舍入到分。成交量和成交额未计入比对。

| 输出 | 含义 |
| --- | --- |
| `commonDays` | 两边都有的已过去日期数。没有交集则停止。 |
| `quoteOnlyDays`、`historyOnlyDays` | 只出现在某一端查询窗口的日期数。窗口长度、更新日和停牌等因素均可能影响结果。 |
| `equalOhlcDays` | 四个价格逐项相等的共同日期数。 |
| `differences` | 每个字段不相等的天数。同一天多个字段不等会分别计入。 |

工作流成功表示完成了核对。遇到差异时会发出提示，仍需检查复权、除权除息、修订、停牌及数值精度。不能据此决定哪家正确，也不能证明上游彼此独立。此项不触发应用查询，不构成盘中双源核验，不改变模拟成交前提。

[离线测试](../tests/market/test_quote_history.py)仅使用合成材料，执行 `python3 -m unittest discover -s tests/market -p test_quote_history.py` 即可复测。
