# 第一次提交时的字段警告与启动代价

使用桌面服务打开设置、计算、投研或文件工具时，旧代码在第一次提交 JSON 才编译请求校验器。FastAPI 在注册路由时已把接口参数名写入字段信息。Pydantic 推迟构建后，首次请求会发出 `UnsupportedFieldAttributeWarning`，提示对整个对象指定别名不生效。测试中出现过 30 条，条数受每个测试是否重建路由影响。它不表示 30 次写入失败。

[本次改动](https://github.com/agtaguero/Stock/commit/fee7f151c2b7cbce4642fa70bf501db2c5bd9c38)只让十个顶层请求类型在注册路由时准备好校验器。其他响应和嵌套对象保留原有按需构建策略。没有在应用中过滤警告或修改依赖。偏好分组、计算、研究命令、演练命令、资源核对、截止查询、日线提交、连接检查、翻页和关闭核对都接受原来的字段。协议导出逐字节一致。

[隔离测试](../../../tests/integration/test_cold_service.py)启动全新解释器，把用户警告视为失败。带当前临时资料库的标识、正确的操作头和一个多余字段访问这十个接口，均须收到原有的 422 响应。核对偏好与投研记录不变。没有打开真实外部服务。

## 两次独立复验

两次测试都只测桌面后台源码，环境为 GitHub Ubuntu 24.04 和 Python 3.12.16。每轮在同一台运行器上对照[改动前](https://github.com/agtaguero/Stock/commit/7641fc5dbc6f3b567aad11a6c9f3eba9308cea09)和改动后。先各打开一次单独记录，再按 AB、BA、BA、AB 的顺序打开 20 对新进程。合计 84 次启动，每次都使用新的临时资料库。每次首次拒绝十种请求时旧版记录 10 条字段警告，改动后为 0 条。两版紧接着第二次拒绝时均为 0 条。

| 轮次与项目 | 原中位数 | 新中位数 | 配对差中位数 | 新版更快 | 原 P95 | 新 P95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 一 · 启动读完数据 | 586.40 | 593.55 | +4.79 | 3/20 | 643.24 | 607.50 |
| 一 · 首次拒绝十类请求 | 19.92 | 16.32 | −3.56 | 20/20 | 20.39 | 16.63 |
| 一 · 再次拒绝十类请求 | 8.41 | 8.38 | −0.02 | 10/20 | 8.81 | 8.48 |
| 一 · 从启动至首次拒绝结束 | 631.40 | 634.49 | +1.11 | 9/20 | 691.21 | 649.58 |
| 二 · 启动读完数据 | 615.68 | 624.67 | +7.76 | 4/20 | 627.65 | 647.76 |
| 二 · 首次拒绝十类请求 | 19.32 | 15.98 | −3.15 | 20/20 | 19.68 | 16.33 |
| 二 · 再次拒绝十类请求 | 8.97 | 8.97 | −0.03 | 11/20 | 9.25 | 9.13 |
| 二 · 从启动至首次拒绝结束 | 661.31 | 666.88 | +3.86 | 7/20 | 676.45 | 689.42 |

单位为毫秒。配对差按每对新版减旧版计算，P95 取升序第 19 项。「启动」包含[原有的首批读取](startup.md)，累计时长还包括两次投研、两次双文件样例读取和第一轮拒绝。时钟在导入测试客户端、设置告警计数器时暂停。记录告警对象也有开销，测到的是此测试条件下的总差别。两组只验证非法输入的首次校验，没有计量实际写入时间。新版本每次启动预先承担几毫秒的代价，换取一致的请求校验行为。**不计作后台启动提速。**

## 复算

- [首次记录](performance/startup/requests-1.json)与[工作流](https://github.com/agtaguero/Stock/actions/runs/53048627464)
- [再测记录](performance/startup/requests-2.json)与[工作流](https://github.com/agtaguero/Stock/actions/runs/53048810036)

[手动流程](../../../.github/workflows/measure-startup.yml)用 `request-bodies` 检查两个固定版本与相同依赖锁。采样程序只记录版本、步骤、计数和计时。复算核实顺序、项目、数量和警告，独立测试另核对两份文件的摘要。

```bash
.venv/bin/python -m tests.performance.request_start --replay docs/evidence/p19/performance/startup/requests-1.json
.venv/bin/python -m tests.performance.request_start --replay docs/evidence/p19/performance/startup/requests-2.json
.venv/bin/python -m pytest -q tests/performance/test_request_start.py tests/integration/test_cold_service.py
```
