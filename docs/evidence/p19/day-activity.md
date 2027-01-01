# 四价一致，成交量和成交额也相同吗

[先看复核口径](../../../tests/performance/day-activity.md) · [原有日线互核](../../market-quotes-p19.md#history) · [字段与单元测试](../../../tests/contracts/day-activity.test.ts)

**先看四价，再核量额。** 2027 年 1 月 1 日的两只固定示例中，同一只股票在两个服务各有 30 个共同历史日。每个日期的开、高、低、收和成交量原数值都相同，金额原数值却全部有差异。后一次补查发现，绝对差除以第一家数值均小于万分之一。两个服务的计量口径还需核实，不能据此确定哪个值更准确。

[宽屏示例](activity-wide.png) · [小窗示例](activity-mini.png)。截图只含合成记录。另用同一安装包在[Ubuntu 24.04](https://github.com/agtaguero/Stock/actions/runs/53086462572/job/164387883973) 和 [Ubuntu 22.04](https://github.com/agtaguero/Stock/actions/runs/53086462572/job/164395002021)分别手动查询沪市和深市固定样例。两个系统各核对 30 个共同日，成交量原数 30 日相同、手数折股后 0 日相同、成交额原数 0 日相同。均能展开说明、查看差额并换日。安装回归各通过 134 项 X11 和 4 项 Wayland，22.04 另过 7 项无 X11 会话检查。此轮重复核对原样本，不增加独立交易日或股票数。

## 在个人库试用

1. 主窗口按 Ctrl+Shift+K，手动查询一只沪深 A 股。点「日线互核」，读完说明后另点「查询TickFlow日线」。两次查询分别向 [A股数据 API](https://ashareapi.com/docs/guides/quote-realtime-price/) 和 [TickFlow 免注册服务](https://docs.tickflow.org/zh-Hans/sdk/python-quickstart)发送该代码。两家都能看到网络地址。只适用于[个人非商业研究](https://ashareapi.com/terms/)。
2. 展开「核对成交量与成交额」。只用这两次返回的数据，不发起第三次请求。第一次查询的北京日期及以后的记录排除，只有一方返回的日期留在原四价对照里。四价不同的共同日也会核量额。
3. 选「量或额数值不同」「缺项或含零」或「估算均价超出范围」，再用两侧箭头逐日查看。四价表自己的筛选不会更改这里的分母。折叠重开即回到全部共同日的最新一日。刷新失败时会看到上次核对的提示。换股或关闭清空。
4. 对每个共同日保留双方各自的数值和后者减前者的差额。仅一方提供数字、精度不符或含零时不计算差额。第一家量以手计，额以元计。第二家的[字段表](https://docs.tickflow.org/zh-hans/api-reference/k线数据/查询-k线数据)列出量和额，未据此确定单位。第一家的手数乘 100 只作为另一种试算，不改变任一来源。

## 可重复的检查

[先登记](https://github.com/agtaguero/Stock/commit/568f0bdf452b0b158ee6132f6f37077c23801a39)后执行。手动运行 [quote-contract](../../../.github/workflows/quote-contract.yml)，分别选 `SH_ACTIVITY` 与 `SZ_ACTIVITY`。每次只用一个固定代码，不调用模型、不存回包。首次开发检查因[独立运行时缺长历史日历](https://github.com/agtaguero/Stock/actions/runs/53085520152/job/164384895137)在联网前退出。[修复](https://github.com/agtaguero/Stock/commit/a46f42ab5ab9663e66bd63efac6fb81e40161b7e)后先在离线环境加载两份日历和实际桌面解析器。

| 首轮 | 共同日 | 仅单侧 | 四价一致 | 量原数相等 | 第一家手数 × 100 后相等 | 额原数相等 | 第一家均价在区间内 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [600667.SH](https://github.com/agtaguero/Stock/actions/runs/53085624255/job/164385193569) | 30 | 0 | 30 | 30 | 0 | 0 | 30 |
| [000001.SZ](https://github.com/agtaguero/Stock/actions/runs/53085678081/job/164385351794) | 30 | 0 | 30 | 30 | 0 | 0 | 30 |

两组各 30 日均有两边的正数。金额原数差的绝对值都至少为 1。第一家成交额除以手数再除以 100 的估计均价落在当日高低之间，包括两端。这里按同一根日线的原数交叉相乘，不先将均价四舍五入。超界时需要复查数据的精度与统计范围。两个服务均未报告旧缓存或降级，不能证明两家上游独立。

### 探索性补查

见到首轮结果后才[登记金额量级与精度检查](https://github.com/agtaguero/Stock/commit/aaba6b8a805d63618c4631dd85bc32cea2c99b90)。另查相同固定样例，不作为新增独立样本。下表以第一家金额数值为分母。两边都以相同单位计量的假设尚未得到证实。

| 补查 | 第二家较大 | 第二家较小 | 非零相对差低于百万分之一 | 至少百万分之一、低于万分之一 | 至少万分之一 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [沪市](https://github.com/agtaguero/Stock/actions/runs/53085812597/job/164385785364) | 16 | 14 | 10 | 20 | 0 |
| [深市](https://github.com/agtaguero/Stock/actions/runs/53085854563/job/164385916808) | 19 | 11 | 6 | 24 | 0 |

分别测试将一边金额转为单精度能否与另一边恰好相等，两向均为 0 日。把一方的金额原数乘以 100、1,000、10,000 或 100,000,000 后再比较，两向均无相对差小于万分之一的情况。若假设第二家也以手和元计，两组各 30 日估计均价也能落入自身高低区间。这些结果未查明差异的产生原因。两次均只记汇总数，不对外提供原始行情。

## 边界和复验

[主进程](../../../apps/desktop/main/quotes.ts)只在短窗口历史互核中读取额外两列，长度须与日期一致。日线互核按从新到旧的日期再对齐。数值在 JSON 解码后按十进制字符串转定点整数，最多八位小数，带小数时最多十五位有效数字。原始服务文本的精度无法还原。缺数、负数或异常精度不当作相等。单列不可用时四价继续保留。[显示与核对](../../../apps/desktop/renderer/quotes/dayActivity.ts)不把任何差额转成交易信号，不向研究、模型、通知或持仓发送数据，不增加正式盘中观察天数。

```bash
node --no-warnings tests/platform/activity-runtime.mjs
pnpm exec vitest run tests/contracts/day-activity.test.ts tests/contracts/reference.test.ts --maxWorkers=1
pnpm test:e2e tests/e2e/quotes.spec.ts --grep 日线互核
```
