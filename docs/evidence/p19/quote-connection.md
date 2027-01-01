# 个人行情查询中途失败时怎么办

在「日线互核」中，先看服务名和上次成功核对的接收时间。核对失败时，已经打开的同一股票可能保留上次结果。当天没有新数据和这一次没有收到数据，是两件事。切换股票后请按新代码查询。无需提供密钥或个人账户。

![读取正文中断时保留上次完整核对](connection-narrow.png)

[本机宽屏](connection-wide.png) · [受测构建](https://github.com/agtaguero/Stock/commit/f1bce36377a45b10331f957b0e396371b9fe80db) 在 [Ubuntu 24.04](https://github.com/agtaguero/Stock/actions/runs/53097207927/job/164421802432) 和 [Ubuntu 22.04](https://github.com/agtaguero/Stock/actions/runs/53097207927/job/164429761785) 各通过 139 项 X11 与 4 项 Wayland，22.04 另过 7 项 Mutter。完整检查覆盖连接故障，图来自同版的本机断流与解析失败演练。错误样例为合成响应，不能事后确定先前实查失败的根因。

| 提示 | 先检查什么 |
| --- | --- |
| 断网、解析失败、代理或隧道失败 | 检查网络、DNS 或系统代理。软件不会改动这些设置。 |
| 证书校验未通过 | 核对系统日期和网络环境。保留证书检查。 |
| 连接中断、无法建立连接、等待响应超时 | 还没有可用的响应。网络稳定后，在原页面手动再查一次。 |
| 已收到响应头，读取中断或读取超时 | 这次没有读完。不能拿已收到的部分更新行情。 |
| 拒绝访问、服务端出错、要求等待 | 看服务名和等待时间。不要连续点刷新。 |
| 格式或内容检查未通过 | 核对来源与请求口径。已读完但无法解析的内容也会被拒绝。 |

每次发起查询都由本人操作。应用不会定时重试，不会将代码交给另一家补查。若服务在响应头里给出有效等待时间，即使正文中断或不能解析，仍保留等待。手动取消和切换页面分别按原规则清理。

## 这次修正的依据

[首次 22.04 首页实查](https://github.com/agtaguero/Stock/actions/runs/53107577472/job/164460500923)在报错时未匹配到具体原因。原脚本只搜索几组中文提示，不能据此判断是哪种失败。现在首页单查和收藏刷新从同一组固定分类读取错误，校验时只接受完全匹配的名称。服务正文、代码、请求地址和系统错误原文不写入记录。未识别的错误照常中止，不会换源、补价或自动再查。见[分类测试](../../../tests/platform/home-check.test.mjs)和[界面复验](../../../tests/e2e/quotes.spec.ts)。

[P1.9.5 首次 22.04 检查](https://github.com/agtaguero/Stock/actions/runs/53091715635/job/164412704435)已查到主来源和同源复权，随后 TickFlow 历史行情提示「无法连接」。[使用同一安装包重查](https://github.com/agtaguero/Stock/actions/runs/53091715635/job/164414714723)通过。旧记录无法确认失败发生在网络、服务还是传输的哪一步。新增提示只能帮助以后的诊断。

[主进程](../../../apps/desktop/main/quotes.ts)按 [Electron 会话请求](https://www.electronjs.org/docs/latest/api/session#sesfetchinput-init)返回的响应区分阶段。仅当错误完整匹配选定的 16 个 [Chromium 网络错误名](https://chromium.googlesource.com/chromium/src/+/main/net/base/net_error_list.h)时细分连接原因。遇到未知错误、地址片段、第三方错误说明或动态属性时仅提示所处阶段。仅向界面传已知来源、固定分类和适用的等待时刻，不传出站地址、异常文本或调用栈。自动复核的[错误记录](../../../tests/platform/quote-live.mjs)也只输出预先列出的提示类别。

[合成回包测试](../../../tests/contracts/quote-connection.test.ts)覆盖九类入口、两种收盘汇总、两家服务，区分断流、无法解码、正文截断、HTTP 拒绝、限流与手动恢复。[桌面演练](../../../tests/e2e/quotes.spec.ts)在成功后人为中断读流，检查旧核对仍有标注，点击刷新后才更新。没有在真实网络中人为制造这些故障。
