# 观潮 P1.8 · 桌面行情接入与复测

[查询与安装](evidence/p18/README.md) · [界面性能与模型并行测试](evidence/p18/performance.md) · [接口文档](https://ashareapi.com/docs/endpoints/quote/) · [时效定义](https://ashareapi.com/wiki/freshness/) · [服务条款](https://ashareapi.com/terms/)

## 查询路径

个人在主窗口主动查一只股票时，桌面直连 A股数据 API。免费匿名档可用于个人非商业研究。开发验证只用公开的示例代码，不建立公共数据服务，不将回包或真实报价截图提交到仓库。使用范围变更或接入长期计划前先核对许可。

| 边界 | 约定 |
| --- | --- |
| [桌面协议](../packages/contracts/online.ts) | 校验 6 位代码及对应市场。上海、深圳显式区分，既不接受自由地址，也不接受批量列表。代码格式不是上市状态证明。 |
| [主进程](../apps/desktop/main/index.ts) | 仅允许已登记主窗口的受信任主框架发起查询或取消。使用独立内存会话，禁用 HTTP 缓存，不转用后台的令牌和存储。渲染进程继续使用原内容安全策略。 |
| [报价读取](../apps/desktop/main/quotes.ts) | 固定 `https://api.ashareapi.com/v1/quote` 与单个 `code`。GET、不带凭据、不接受跳转，单次响应上限 128 KiB。12 秒中止，同时最多一笔，每分钟最多五笔，遵守上游限流。无需第三方密钥，无收费回退。 |
| [查询与收藏](../apps/desktop/renderer/quotes/QuoteSheet.tsx) | 只有提交或刷新才发送请求。关闭尝试取消在途查询并清空组件内的报价，最近最多 12 只。只保存主动收藏的规范化代码，保存在此设备的桌面资料目录，未随服务器数据库备份。 |
| [日 K 和明细](../apps/desktop/renderer/quotes/DayChart.tsx) | 按数据源的日线绘图。K 线颜色比较本条开盘和最新价，报价区比较本条与上条的最新价，两个颜色可以不同。不补缺日、不造分时、不自行复权。 |

## 校验与降级

- 返回 HTTP 200 仍需验证 `ok`、接口名、非空数组、日期及开高低最新价。单股接口可能没有回显代码，使用当前请求的规范代码关联。若有市场代码字段则核对。拒绝未来日期、无效日历日期、重复、乱序和不符合高低价范围的记录。同股刷新若日期倒退，会保留原结果并提示。
- 日期按上海时区比较。最新行没有盘中报价时刻，接收时间只标明桌面何时得到这份数据。缓存年龄来自服务方，无法代表从交易所成交到桌面显示的延迟。
- `volume` 以手为单位，独立于用股计量的历史数据协议。成交额为元，换手率为百分数。未知值不补零。保留非当日、缓存、降级、超时和请求受限的区别。没有自动重试，也不会切到演示回放填空。
- 研究回放与模拟撮合要求可核对的来源时间、口径和证据链。本次的个人查询达不到这些要求。不得把它计入[双源现场观察](checks-1.0.0.md#live)或用作交易依据。

## 复测

常规测试保持离线。[单元测试](../tests/contracts/quotes.test.ts)覆盖代码与时区、坏数据、限流、取消和超时。[桌面测试](../tests/e2e/quotes.spec.ts)由 Playwright 在测试主进程中安装合成响应，验证交互和副窗隔离。[本机模型测试](../tests/e2e/local.spec.ts)先读取一条合成行情，再拦截回环模型请求，核对没有将证券、价格、行情源或文件名发给模型。测试替身和第三方行情原文都不进入安装包。

在 Linux 桌面按[源码准备](running.md#从源码运行与复验)完成依赖安装后执行。

```bash
pnpm test tests/contracts/quotes.test.ts
pnpm build
pnpm test:e2e tests/e2e/quotes.spec.ts tests/e2e/local.spec.ts
```

只有手动触发的以下两种验证会请求公开样例。普通 push、标签、拉取请求及桌面安装不会查询行情。

- [独立格式检查](../.github/workflows/quote-contract.yml)可选 SH 或 SZ，只发一笔固定公开样例请求。日志只含状态、字段类型、条数和布尔检查结果。服务端拒绝、降级、字段异常与网络故障须分别排查。
- 在 P1 分支手动运行[应用检查](../.github/workflows/application.yml)并选中 `sample_quote`，分别在 24.04 和 22.04 使用已安装的同一个桌面包，执行[沪市和深市各一笔查询](../tests/platform/quote-live.mjs)。对照报价区和明细表的值与日期。日志不记录报价。若失败先读错误类别，不用缩短请求间隔或切换付费服务。

```bash
gh workflow run application.yml --repo agtaguero/Stock --ref feature/p1-integration -f sample_quote=true
```

[2026-12-31 的格式实测](https://github.com/agtaguero/Stock/actions/runs/52922949666)通过，返回 30 条日线，最新日期等于当天上海日期。该次检查没有缓存滞后或降级标记。[首次请求](https://github.com/agtaguero/Stock/actions/runs/52921905977)虽返回 HTTP 200，内容未满足成功条件，原因未确认。少量实测不代表可用率或盘中时效。

首次[22.04 安装版深市检查](https://github.com/agtaguero/Stock/actions/runs/52923072597/attempts/1)在打开桌面后未获可用报价。当时没有记录 HTTP 状态，无法判断是哪一层失败。约一分钟后[用相同的 000001.SZ 独立复查](https://github.com/agtaguero/Stock/actions/runs/52925575665)，返回 30 行，日期为上海当天，无缓存过期或降级标记。依照[数据源错误说明](https://ashareapi.com/docs/errors/)，P1.8 将 HTTP 成功但 `ok: false` 单独显示为取数失败，保留输入，并让用户自行选择是否重试。

## 两个服务的历史日线是否吻合

[单独的开发核对](market-history-check.md)使用免注册服务，各取一笔沪市和深市示例。按上海日期排除今日，各有 29 个共同历史日期。两边返回的开、高、低、收逐日一致。历史端各多一个日期，未计入相同或不同。两家服务可能使用共同上游，未证明独立性。桌面应用仍只访问一个报价源，没有加入第二个服务的客户端。
