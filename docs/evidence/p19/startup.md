# 桌面后台启动与独立复算

2027-01-01 · [安装版性能与最初中断](performance.md) · [采样程序](../../../tests/performance/startup_desktop.py) · [复算程序](../../../tests/performance/startup_report.py)

## 测量范围

把问题拆成三项。桌面后台完成首批读取要多久，推迟初始化会让第一次打开投研或双文件核对多等多久，以及单独启动计算进程要花多久。四次实验各自在一台 GitHub 托管的 Ubuntu 24.04 运行器上完成。**只在同一轮运行器内比较。** 环境性能不同，不能把四次的绝对值当作版本时间线。

- 同一套锁定依赖，Python 3.12.16。A 为 [P1.8](https://github.com/agtaguero/Stock/commit/ec29a14b5d897a608ea453edcc1020733e1251c3)，B 为 [P1.9](https://github.com/agtaguero/Stock/commit/07784547ad98489421f9925b1fe5c9000bec605a)，C 为[优化前开发版](https://github.com/agtaguero/Stock/commit/eba56229cb93c05f20dd0017b74c5bf0128b446a)，D 为当次候选。每组先用独立进程分析导入，随后每轮按 ABDC、BCAD、CDBA、DACB 循环，共 20 轮、80 个独立进程和 80 份新资料库。导入分析只用来定位问题，累计时间互相重叠，不相加。
- 每个进程用 `desktop=True` 建立路由，载入服务协议，启动资料库，顺序读取健康、个人偏好、13 只演示证券的快照和本机版本。下表「启动」是这些阶段的总耗时。合成请求走进程内 ASGI，跳过加载测试客户端的耗时。只从应用模块导入前计时，不含启动 Python、绑定端口、网络、Electron 或绘制。源码生成虚构逐笔，安装版另用打包时冻结的演示数据，二者不可直接换算。
- P1.9 起再读投研两次。C 和 D 在后两次实验还会读两次双文件示例，确认两份结果相同、同刻 8 组、价格一致 2 组、冲突 1 组、不可比 5 组。没有调用远程模型或行情。「至首次核对」包含启动、两次投研和第一次双文件核对。各次先加总再统计。中位数差和配对差的中位数分列，P95 取排序后的第 19 项。
- [独立工作流](../../../.github/workflows/measure-startup.yml)只接受限定的分支。执行前核对三个基线提交和四份依赖锁。只上传模块计时、提交标识、阶段时钟与顺序。凭据、文件路径、行情和响应正文均不进入计时文件。

## 启动与首次操作

单位为毫秒。最后一列给出同一轮 D 比 C 启动更快的次数。D − C 是 20 个配对差的中位数。

| 实验与逐条数据 | P1.8 | P1.9 | C | D | D − C | 更快 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [相同应用代码](performance/startup/control.json) | 630.08 | 678.43 | 688.53 | 689.57 | −3.94 | 11/20 |
| [延后构建校验器](performance/startup/all-deferred.json) | 617.38 | 660.76 | 672.53 | 640.39 | −26.08 | 19/20 |
| [再按需加载本机工具](performance/startup/optional.json) | 452.30 | 483.95 | 491.92 | 466.69 | −24.71 | 20/20 |
| [相同提交复验](performance/startup/replicate.json) | 598.21 | 646.75 | 657.32 | 620.24 | −38.05 | 19/20 |

[第一轮](https://github.com/agtaguero/Stock/actions/runs/52998576261)把相同的应用代码放在 C 和 D，复核机器噪声。两组启动中位数只差 1.04 毫秒，配对方向接近各半。[第二轮](https://github.com/agtaguero/Stock/actions/runs/52999956185)用 [Pydantic 的 defer_build](https://docs.pydantic.dev/latest/api/config/#pydantic.config.ConfigDict.defer_build)在首次使用时构建校验和序列化逻辑。首次投研由 4.99 增至 10.36 毫秒，计入这次读取后的累计中位数仍从 677.42 降至 650.54 毫秒。

[第三轮](https://github.com/agtaguero/Stock/actions/runs/53000758670)加入[按需加载](https://github.com/agtaguero/Stock/commit/d4add3d)。首次投研从 3.50 增至 7.23 毫秒，首次双文件示例从 2.35 增至 7.18 毫秒，第二次分别为 2.93 和 1.42 毫秒。至首次核对从 500.61 降至 484.22 毫秒。**仍有一部分等待转移到了第一次操作。** 这些结果不能证明首次打开每一种工具都变快。

[第四轮](https://github.com/agtaguero/Stock/actions/runs/53001073445)重新检出同一组提交。首次投研由 4.74 增至 10.13 毫秒，首次双文件示例由 3.16 增至 9.52 毫秒。至首次核对由 669.07 降至 644.19 毫秒。总时间在第三轮快 20 对、第四轮快 18 对，另两对较慢。两轮候选启动中位数仍高于各自的 P1.8。

## 两个独立子进程

后两次实验完成桌面计时后，分别用 C 与 D 的 `python -m apps.server --worker` 启动两个固定任务。每项各预热一次，再按 CD、DC、DC、CD 循环，20 对新进程。时间包含创建进程、加载、计算、写出和退出。另从父进程读取子进程的 CPU 用时差。排除因子结果中每次变化的资源计数后，逐项对照全部计算结果。团队额度检查仍须为零外部请求、零支出。

| 同一运行器内的比较 | 固定因子 C → D | 团队额度检查 C → D | 各自更快的次数 |
| --- | ---: | ---: | ---: |
| 第三轮，毫秒 | 264.52 → 88.41 | 222.39 → 51.52 | 20/20、20/20 |
| 第四轮，毫秒 | 335.63 → 111.96 | 283.74 → 64.28 | 20/20、20/20 |

耗时下降主要对应[子进程入口](../../../apps/server/jobs.py)不再为类型注解导入资料库组件。两项任务的计算公式和限制未变。[隔离进程回归](../../../tests/integration/test_cold_service.py)检查运行时没有加载 SQLAlchemy 或存储模块，以及从独立后台新建库到桌面 12 个并发首读的结果。其他历史数据任务有自己的计算成本，不套用这里的比例。

## 按原始计时复算

在集成分支仓库根目录执行。每份输入都固定候选提交，拒绝缺轮、调序、重复字段、类型不符和未知数据。出错时请保留原文件。

```bash
p=docs/evidence/p19/performance/startup
.venv/bin/python -m tests.performance.startup_report "$p/control.json" c706c217c7dd47ff00c4f4e6cb46bf2b6506262a
.venv/bin/python -m tests.performance.startup_report "$p/all-deferred.json" 8b4fce97610005890b96ab74736b0cad23d6ee08
.venv/bin/python -m tests.performance.startup_report "$p/optional.json" defd7be9537f3bd7d51d1ee1350b33061ae33beb
.venv/bin/python -m tests.performance.startup_report "$p/replicate.json" defd7be9537f3bd7d51d1ee1350b33061ae33beb
.venv/bin/python -m pytest -q tests/performance/test_startup_report.py tests/integration/test_cold_service.py
```

## 复用历史实验

在 [main 的手动启动检查](https://github.com/agtaguero/Stock/actions/workflows/measure-startup.yml)继续使用原来的选择项。`feature/p19-startup` 与 `feature/p19-patch` 是两个选项的名字。它们分别检出 [c779c76](https://github.com/agtaguero/Stock/commit/c779c76d6ac92b99cc44c7e3f5cec3a5a03feb31) 和 [1e093f2](https://github.com/agtaguero/Stock/commit/1e093f2098e73bb96146f068ab2f70f694267177)，清理开发分支后仍可重跑。`feature/p1-integration` 选项使用执行时的集成提交。[迁移复核](../../ci-preflight.md#历史实验与分支清理)与本页原始四轮计时分开记录。
