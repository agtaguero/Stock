# 观潮 · Ubuntu 双系统 CI 实测

在同一版本 P1.9.10 上依次合入 [#2](https://github.com/agtaguero/Stock/pull/2)、[#3](https://github.com/agtaguero/Stock/pull/3)、[#4](https://github.com/agtaguero/Stock/pull/4)。先查两套系统能否实装同一份包，再看检查时间。各次构建分别核对，不要求压缩包跨构建逐字节相同。

## 合并前，手动升级与回退

三个分支都先对齐当时的集成提交。同一场运行在 Ubuntu 24.04 和独立的 Ubuntu 22.04 虚拟机安装 P1.9.9，升级至新包，再用旧版和独立备份验证回退。三次都启用最近 20 次统计，关闭联网行情与额外的性能采样。普通 PR 作业只解包检查，未计作实装。

| 运行 | 提交 | 到结果 | 作业合计 | 两套实装重叠 | X11 用例 24 / 22 | 24.04 X11 用时 | Python / 桌面 / 平台脚本 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [#2](https://github.com/agtaguero/Stock/actions/runs/53269140720) | [d85eb4b](https://github.com/agtaguero/Stock/commit/d85eb4b7dbb45b1f3efb0a133dda3ae7c10795e8) | 42 分 57 秒 | 42 分 52 秒 | 串行 | 212 / 212 | 12 分 51 秒 | 4137 / 1513 / 22 |
| [#3](https://github.com/agtaguero/Stock/actions/runs/53273787509) | [7a7e1e9](https://github.com/agtaguero/Stock/commit/7a7e1e97e5ea20bb05814c8a37ccfdc3ef675d1b) | 29 分 05 秒 | 49 分 30 秒 | 20 分 31 秒 | 212 / 212 | 14 分 02 秒 | 4148 / 1513 / 24 |
| [#4](https://github.com/agtaguero/Stock/actions/runs/53278361997) | [2ee4ad4](https://github.com/agtaguero/Stock/commit/2ee4ad4c5d32444a925c65001cdf9fd7cf5d3a7e) | 28 分 21 秒 | 48 分 13 秒 | 19 分 58 秒 | 212 / 212 | 13 分 24 秒 | 4186 / 1513 / 24 |

从 #2 到 #3，等待时间缩短 13 分 52 秒（32.3%），作业合计增加 6 分 38 秒（15.5%）。#3 在构建成功后两套系统同时运行了 20 分 31 秒。两个系统分别核对下载的构建摘要。

## 合并后，集成分支推送

每次合并后重新构建并实装，不做跨版本升级或联网查询。每次推送都重新执行两组静态检查并保存预检记录。#4 修改工作流，仍执行全部用例。随后分别合入[日线缺报定位](bar-gaps.md)和[投研回执复核](../p2/receipt-pair.md)。

| 运行 | 提交 | 到结果 | 作业合计 | 两套实装重叠 | X11 用例 24 / 22 | 24.04 X11 用时 | Python / 桌面 / 平台脚本 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [#2](https://github.com/agtaguero/Stock/actions/runs/53273589854) | [9f9d1e5](https://github.com/agtaguero/Stock/commit/9f9d1e5b331a9292a1a1afa002987cff09d686b2) | 42 分 56 秒 | 42 分 51 秒 | 串行 | 212 / 212 | 12 分 53 秒 | 4137 / 1513 / 22 |
| [#3](https://github.com/agtaguero/Stock/actions/runs/53278098283) | [e560688](https://github.com/agtaguero/Stock/commit/e56068898737b407e87f1d704f32404520163582) | 28 分 25 秒 | 47 分 37 秒 | 19 分 17 秒 | 212 / 212 | 12 分 56 秒 | 4148 / 1513 / 24 |
| [#4](https://github.com/agtaguero/Stock/actions/runs/53281344347) | [e490a64](https://github.com/agtaguero/Stock/commit/e490a64337f732243f0fbb1c883a92b2dd876a40) | 27 分 42 秒 | 47 分 42 秒 | 20 分 06 秒 | 212 / 212 | 13 分 55 秒 | 4186 / 1513 / 24 |
| [行情改动](https://github.com/agtaguero/Stock/actions/runs/53284395002) | [68f8c6a](https://github.com/agtaguero/Stock/commit/68f8c6af6d2f82a22175c937399a4e22c703a0bf) | 26 分 40 秒 | 45 分 37 秒 | 19 分 01 秒 | 151 / 212 | 10 分 49 秒 | 4186 / 1516 / 24 |
| [投研改动](https://github.com/agtaguero/Stock/actions/runs/53287329242) | [6ec7699](https://github.com/agtaguero/Stock/commit/6ec7699d2fd90b1e8fdce30e2e559be7d973f61b) | 27 分 53 秒 | 45 分 04 秒 | 17 分 16 秒 | 149 / 212 | 11 分 14 秒 | 4186 / 1516 / 24 |

从 #2 到 #3，等待时间缩短 14 分 31 秒（33.8%），作业合计增加 4 分 46 秒（11.1%）。表中六次 CI 改动的桌面资源归档摘要相同。用例数量的差异包括新加的工作流测试。

本地用锁定的依赖从两次推送分别重建。#4 的 123 个桌面资源与日线改动后的 122 个资源，分别按路径和内容生成清单，两份清单的摘要都与对应的构建、安装记录一致。日线图开始直接使用交易日历，编译后不再单独生成 `sessionPlan` 脚本，日期运算出现在主脚本。只核对文件总数无法判断内容是否一致。

与 #4 的完整推送相比，日线改动使 24.04 的 X11 用例从 212 项变为 151 项，执行时间缩短 3 分 06 秒（22.3%）。整次等待时间缩短 1 分 02 秒（3.7%），作业合计缩短 2 分 05 秒（4.4%）。22.04 仍跑 212 项，两个系统均保留 4 项 Wayland 检查。22.04 另跑 7 项 Mutter 检查和输入法验证。两套系统都核对了安装后窗口的身份。

投研推送扩充了一项测试，桌面程序的归档摘要与日线改动后相同。两套系统都运行了回执配对用例，按 24 种顺序逐一检查，含 360 个观察状态和 1,440 行结果。与 #4 的完整推送相比，24.04 的 X11 用例从 212 项变为 149 项，执行时间缩短 2 分 41 秒（19.3%）。整次等待时间增加 11 秒（0.7%），作业合计缩短 2 分 38 秒（5.5%）。22.04 仍跑 212 项。用例减少只影响 24.04 的这一环节。两套系统并行时，结束时间还要看较慢的作业。

## 如何复查

点表中的运行可查看完整记录。按文件名和用例名称，逐条核对 X11 实装通过记录与 Playwright 列出的应跑清单。#4 新增的 8 个关键标签另行比对，之前的记录按原名核对。时间从创建运行到首轮最后一项成功作业结束，包含排队。作业合计按开始和结束时间分别相加，重叠部分计入两次，不能由此推算费用。重叠只计算两项安装作业同时运行的时段。各次使用不同的托管运行器，每种情况只有一次配对，不能保证后续每次都有相同幅度。

各次首跑均通过，无重跑。写入工作流摘要的步骤用时 8 至 10 秒。最后一次推送结束后，用[同一统计脚本](../../../infrastructure/development/ci_health.py)读取最近 20 次已结束应用检查，19 次首过、0 次首轮失败、1 次取消、0 次其他结论，缺失 0 次。成功用时中位数为 1662 秒，P90 为 2708 秒。这个窗口还包括其他分支和不同触发方式，只用来检查报告是否正常。

下表链接到各次独立虚拟机的实测记录。按提交、运行、桌面包和独立后台分别比对两套系统，所有配对一致。保存的构建产物可能到期，摘要随文保留。

| 22.04 作业 | 实测记录编号 | 两套系统的桌面包 SHA-256 |
| --- | ---: | --- |
| [#2 手动](https://github.com/agtaguero/Stock/actions/runs/53269140720/job/164973243166) | 18455811762 | `364c6039f446699cc96e819599cb949f1d61e130f86de2cdd02344f0dd5c208f` |
| [#3 手动](https://github.com/agtaguero/Stock/actions/runs/53273787509/job/164982855169) | 18456074511 | `932fa72ae66d8d908fc0d4c64d7cb4b50f006bab32e7c4b4ece46c2175c63cc2` |
| [#4 手动](https://github.com/agtaguero/Stock/actions/runs/53278361997/job/164997031725) | 18458444478 | `62648a15ba019328698b11ea559e887c4302be08947225eda1a7fa5d675f46a5` |
| [#2 推送](https://github.com/agtaguero/Stock/actions/runs/53273589854/job/164987549056) | 18457651472 | `eed236472602430076fdadd5bffa7c1d2e2d135987db99dcbf4db04ec47c97ef` |
| [#3 推送](https://github.com/agtaguero/Stock/actions/runs/53278098283/job/164996776758) | 18458118804 | `6325412ea9ccea93959976d41426885093b41dca8496169a16d2e76c5993ae6d` |
| [#4 推送](https://github.com/agtaguero/Stock/actions/runs/53281344347/job/165006456443) | 18460825141 | `5390b608b34d5deb06e5df0fd11e7a29e15657d16390c23ea6ca5c4497557ef0` |
| [日线图](https://github.com/agtaguero/Stock/actions/runs/53284395002/job/165016122132) | 18462035423 | `a7c4b676facf8cee8191ac05f27b6132dfb5bf71e288d24464f35c01f6b10f13` |
| [回执回看](https://github.com/agtaguero/Stock/actions/runs/53287329242/job/165025695701) | 18461678943 | `f2fe18e85c5b9453963c01ef2c5ffb3ac24b5eb8da5ec11d7e44da5c8a3630d2` |

[选择规则与本地复测](../../ci-diagnostics.md) · [发布时如何核对安装与回退](../../ubuntu-releases.md)
