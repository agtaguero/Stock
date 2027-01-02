# 观潮开发分支的推送与构建预检

## 本地使用

在仓库根目录按[源码启动说明](../README.md#从源码快速启动)准备锁定依赖。日常开发可用 `pnpm ci:check` 完整检查当前工作区，包含尚未提交的变更。该命令不会改写样例、协议或离线页面。

`pnpm install --frozen-lockfile` 在普通单工作区克隆中通过 `prepare` 启用本仓库的 `.githooks/pre-push`，只设置本克隆的 `core.hooksPath`。CI、源码压缩包、多工作区和已有 Git 钩子的环境不会自动改动配置。

- 已安装依赖的单工作区可运行 `pnpm ci:hooks`。用 `git config --get core.hooksPath` 核对结果。
- 多工作区共享本地 Git 配置。只有各工作区都准备好后才显式运行 `pnpm ci:hooks`。有现成钩子时，安装程序会保留它们。需要串联时让现有钩子与本仓库的脚本各自读取同一份完整的 Git 标准输入。
- 如需撤销本工具安装的设置，先确认 `git config --local --get core.hooksPath` 为 `.githooks`，再运行 `git config --local --unset core.hooksPath`。
- 跳过安装脚本或 Git 钩子的客户端没有本地拦截。远端工作流仍独立执行预检。

Git 推送时逐个检查要更新的提交。分支和附注标签指向同一提交时只检查一次，删除引用无需构建。脚本把目标提交解到临时目录，排除静态检查不用的 PDF、PNG 与 MP4，链接本机已有的 `.venv` 和 `node_modules`。它不会切换分支、暂存改动或安装依赖。锁文件不同或目标提交缺少预检工具时，请在对应版本的工作区推送。检查失败后修复并提交，再推送新提交。

## 哪些检查可以共享

| 检查 | 执行条件 |
| --- | --- |
| 22.04 样例清单、行情模块加载、原生 Node 加载桌面测试入口、前后端协议一致性 | 每个提交都执行。工作流在下载依赖前先核对样例清单 |
| Python 格式、静态规则与类型 | 仅当 Python 输入和工具指纹都一致时可复用 |
| 桌面格式、TypeScript 类型与离线单页逐字节重建 | 仅当桌面输入和工具指纹都一致时可复用 |
| 完整测试、打包、安装、升级回退、交互及发布验证 | 各自按原工作流条件执行，不复用预检结果 |

离线样例和安装版脚本会直接从 Node 加载 `tests/e2e/fixture.ts`。预检使用原生模块解析验证这个入口，不启动图形会话。[桌面失败诊断](ci-diagnostics.md)只在指定的 Playwright 测试中加载。

两组指纹分别包含路径、内容、检查脚本、工作流、锁文件、构建配置和工具版本。修改源文件、增删样例、调整检查规则或切换运行器镜像版本都会使相关结果失效。纯 Markdown 与上述大型媒体不参与静态指纹，仍由原有文档与发布流程验证。

本地只在 Git 公共目录的 `stock-p0/` 下记录通过的指纹。相同输入使用文件锁顺序检查，同一克隆的不同工作区可以复用结果。失败不记为通过。手动执行 `pnpm ci:check` 忽略这些记录。

## GitHub Actions

应用工作流在安装桌面系统库、下载 Electron 和启动完整测试前完成预检。独立的离线页面工作流先检查可重建性、类型与单测，再准备浏览器和中文字体。

GitHub 的[缓存访问范围](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#restrictions-for-accessing-a-cache)限制同级分支直接读取彼此的缓存。这里由 `feature/p1-integration` 的推送生成只含两组摘要的短期记录，保留三天。功能分支通过只读 Actions 接口核对最近一次成功的集成推送、仓库、工作流、提交和记录名称。不会下载其他分支的代码、依赖或构建产物。

只有同仓库 `feature/*` 的普通推送和手动运行可读取记录。集成分支自身、PR、版本标签、升级回退和发布分支独立检查。查询失败、记录过期、来源不符或结果不唯一时重新检查。摘要保存失败只影响复用，任何实际预检失败都会中止后续构建。

## 回归验证

```bash
pnpm ci:check
.venv/bin/pytest -q tests/integration/test_ci_preflight.py tests/integration/test_jammy_inputs.py tests/integration/test_ci_dependencies.py tests/integration/test_sample_window.py
python3 -m unittest discover -s infrastructure/releases
```

回归测试使用临时本地仓库，覆盖脏工作区、非当前分支推送、附注标签、分支删除、旧钩子保护、输入变更、来源校验和查询失败时重新检查。不会触发实盘、联网行情或 GitHub 发布。

## 预检实测

[PR #1](https://github.com/agtaguero/Stock/pull/1) 按 P1.9.9 的集成提交 [6421e14](https://github.com/agtaguero/Stock/commit/6421e14afbbd832742c0d08af989a8d97100be17) 复验，于 [216e879](https://github.com/agtaguero/Stock/commit/216e879a5853db1c6f4ca040c99db22026e3f223) 合入 `feature/p1-integration`。发布标签仍指向已验收的桌面包源码。

### 本地检查

在 [f6504dc](https://github.com/agtaguero/Stock/commit/f6504dc97fc953e6caf727f76f9c880bd6cc2c8e) 的干净导出目录中使用同一组锁定依赖，顺序运行五次 `preflight.py --ci`。从第二次开始，都传入第一次生成的本地摘要。每种变更做完后恢复原文件。时间是共享 Linux 主机一次试验的实际用时，另有四组桌面长测同时运行。

| 导出目录的变化 | Python 静态检查 | 桌面静态检查 | 秒 |
| --- | --- | --- | ---: |
| 无已有摘要 | 执行 | 执行 | 67.469 |
| README 增加一行 | 复用 | 复用 | 4.712 |
| Python 测试增加一行注释 | 执行 | 复用 | 24.339 |
| 桌面资源测试增加一行注释 | 复用 | 执行 | 44.158 |
| 恢复原样 | 复用 | 复用 | 4.057 |

每次都执行行情模块加载和协议核对。另一次试跑在 Python 文件末尾插入了不符合格式的注释，预检重新执行 Ruff 并拦截了改动，随后才用合规注释做上表五次检查。

未挂载两套依赖时单独运行虚拟机样例检查。移走 `cohort-actions.csv` 后 0.039 秒失败。恢复并在临时桌面测试引用未登记的 CSV 后 0.041 秒失败。撤回改动后 0.038 秒通过。两个故障都发生在准备依赖前。

另以同一提交试跑 `pre-push` 和实际推送。首次 66.742 秒，第二次复用两组本地检查，共 7.297 秒。第二次计入 Git 与远程通信。这组时间和上表分开看。

### 复核入口

复查[普通 PR](https://github.com/agtaguero/Stock/actions/runs/53166099450)、[离线页](https://github.com/agtaguero/Stock/actions/runs/53166099456)和[独立双系统实装](https://github.com/agtaguero/Stock/actions/runs/53166120304)时，请核对工作流事件及实际作业。PR 解包至测试工作区，独立实装才检查升级、回退和 22.04 虚拟机。

### 历史实验与分支清理

[启动检查](../.github/workflows/measure-startup.yml)原有的两项历史选择保留旧名称。它们分别使用 [c779c76](https://github.com/agtaguero/Stock/commit/c779c76d6ac92b99cc44c7e3f5cec3a5a03feb31) 和 [1e093f2](https://github.com/agtaguero/Stock/commit/1e093f2098e73bb96146f068ab2f70f694267177)。`feature/p1-integration` 仍取运行时的分支提交。

从 main 的 [启动实验](https://github.com/agtaguero/Stock/actions/runs/53166464277)、[首个补丁](https://github.com/agtaguero/Stock/actions/runs/53166469061) 与 [P1 集成](https://github.com/agtaguero/Stock/actions/runs/53166473838) 分别下载结果。核对文件摘要并用 [startup_report.py](../tests/performance/startup_report.py) 复算，每份都验证了三个基线、一个候选、80 次启动和 80 次独立计算子进程的顺序与字段。

每次合并推送后按[维护规程](development-agents-1.0.0.md#分支与合并)检查活动任务、已合并的源提交、工作流与历史引用，删除停用的短分支，确认远程结果。

### 合并后在 GitHub 上核对

集成分支的合并提交 [216e879](https://github.com/agtaguero/Stock/commit/216e879a5853db1c6f4ca040c99db22026e3f223) 与 PR 受测的文件树一致。手动触发的功能分支提交 [f91b6be](https://github.com/agtaguero/Stock/commit/f91b6be35fd956bf322a81b188bc545737a0da91) 只改动了 11 份 Markdown 文档。两次来自同一个仓库。下表根据 GitHub 报告的起止时刻计算，单位秒。横线表示没有执行该步骤。

| 事件 | 查摘要 | 预检 | 存摘要 | 系统依赖 | 24.04 作业 | 22.04 虚拟机 | 整次运行 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [PR 解包](https://github.com/agtaguero/Stock/actions/runs/53166099450/job/164637397640) | — | 35 | — | 39 | 1295 | — | 1298 |
| [手动升级](https://github.com/agtaguero/Stock/actions/runs/53166120304/job/164637473492) | — | 34 | — | 41 | 1508 | [1282](https://github.com/agtaguero/Stock/actions/runs/53166120304/job/164647064502) | 2796 |
| [集成推送](https://github.com/agtaguero/Stock/actions/runs/53171834539/job/164655530966) | — | 46 | 1 | 54 | 1589 | [1241](https://github.com/agtaguero/Stock/actions/runs/53171834539/job/164665783111) | 2834 |
| [短分支手动](https://github.com/agtaguero/Stock/actions/runs/53177598356/job/164673706541) | 3 | 4 | — | 43 | 1582 | [889 未通过](https://github.com/agtaguero/Stock/actions/runs/53177598356/job/164684147789) / [1151 复跑](https://github.com/agtaguero/Stock/actions/runs/53177598356/job/164692024860) | 2476 + 1155 |

功能分支首次在 22.04 第 192 项遇到[窄窗切页错位](evidence/p19/workspace-width.md)，191 项通过后停止。仅复跑失败的 22.04 作业，核对了两次使用的安装包归档编号和摘要。最后一行分开列失败和复跑，整次运行列也分列两次耗时，不含等待发起复跑的时间。24.04 作业沿用第一次的结果。

- 集成推送独立执行两组静态检查，生成一个 254 字节的摘要压缩件。另用 GitHub 接口下载原件，核实压缩件摘要和唯一的 `stock-preflight.txt`。其中 142 字节只含两组指纹的记录名与换行。在摘要刚上传及 24.04 通过、22.04 仍在运行时分别查询，两次都得到 `No verified baseline available`。功能分支从成功运行 [53171834539](https://github.com/agtaguero/Stock/actions/runs/53171834539) 读到记录名，两组均命中。预检用时从 46 秒变为 7 秒，后者已计入查询。本次少用 39 秒。24.04 作业本身为 1589 与 1582 秒。整次运行包括安装、桌面操作和虚拟机复核。各次取样环境和触发条件不同，不能按预检差值推算整次加速比例。
- [合并前的集成推送](https://github.com/agtaguero/Stock/actions/runs/53160634544/job/164620171528)先用 38 秒准备系统库，再开始服务与桌面检查。合并后 Ubuntu 22.04 样例核对在依赖准备前结束，静态预检在安装系统库和下载 Electron 前结束。[PR 离线页](https://github.com/agtaguero/Stock/actions/runs/53166099456/job/164637397643)的重建、类型检查和相关单测用 23 秒，随后才准备浏览器和中文字体。[合并后离线页](https://github.com/agtaguero/Stock/actions/runs/53171834564/job/164655530977)按同样顺序执行，重建、类型和单测用 29 秒。断网检查覆盖 20 种导航布局、32 个下载文件与 18 个目标页。
- 每次运行仍核对行情模块、协议、4108 项 Python 测试、1509 项桌面测试、20 项发布脚本和 210 项 X11 测试。按每行最终通过的作业核对，三个实装场景各用本轮构建的包在两套系统上各验证 210 项 X11、4 项 Wayland，22.04 另有 7 项窗口检查。只有表中手动升级一行复验了 P1.9.8 → P1.9.9 → 原备份回退。PR 不安装应用或运行 22.04 虚拟机。

在 GitHub 保留作业日志期间可在已配置的开发环境复查。以下只读取步骤和关键字。三天后不再依赖远端的短期摘要。

```sh
for run in 53171834539 53177598356; do
  gh api "repos/agtaguero/Stock/actions/runs/$run/jobs" \
    --jq '.jobs[] | select(.name == "offline") | .steps[] | [.name,.conclusion,.started_at,.completed_at] | @tsv'
  gh run view "$run" --repo agtaguero/Stock --log |
    grep -E 'Checking against feature/|verified on feature/|Z [+] (pnpm (contracts:check|typecheck)|[.]venv/bin/(ruff|pyright)|node --no-warnings tests/platform/activity-runtime)'
done
```

### 后续复核

- 离线复盘工作流在原路径范围内匹配 `feature/p19-*` 和 `feature/p2-*`，替代 32 个短分支名称。原有集成分支、发布分支、标签和 PR 条件保留。新增同类短分支时无需登记名称。
- [桌面归档检查](../tests/platform/desktop-archive.mjs)用这次运行生成的 `out` 文件逐一核对应用内的 `resources/app.asar`，同时核实入口文件、元数据与摘要。普通 PR 从解包目录读取，其余事件从本次安装目录读取。两套系统仍使用同一份桌面包。
- [回归用例](../tests/integration/test_ci_preflight.py)另验缺少摘要、两份有效摘要并存、错误分支与错误运行编号。以上四种情况都应重新执行静态检查，也不会将失败结果记为可复用。

## 改了工作流之后

[同一功能分支的下一次验证](https://github.com/agtaguero/Stock/actions/runs/53185931254)包含工作流、Python 测试和桌面代码变更。[24.04 作业](https://github.com/agtaguero/Stock/actions/runs/53185931254/job/164700061384)仍用 3 秒找到集成分支成功运行 53171834539，两个指纹都已改变，静态检查重新执行，用时 31 秒。日志中有两组实际执行的命令，没有沿用旧结果。

此轮共通过 4113 项 Python 测试、1509 项桌面单测、20 项发布测试。新加的安装核对比对了 123 个桌面输出文件与包内归档。本地按相对文件名排序，逐一计算文件摘要后重算清单，结果同为 `a8af7aeb32015c2c3a4639fefb4fd027db7968f15053e11c97b7d53ffab83059`。两套 Ubuntu 均通过 212 项 X11 及 4 项 Wayland，[22.04 独立虚拟机](https://github.com/agtaguero/Stock/actions/runs/53185931254/job/164708993585)另通过 7 项 Mutter。此次没有启用升级或联网查询，安装包仅用于回归。

## 发布后再次核对摘要切换

P1.9.10 的[标签推送](https://github.com/agtaguero/Stock/actions/runs/53200474313)和[发布记录合入集成分支](https://github.com/agtaguero/Stock/actions/runs/53201074401)均独立执行两组静态检查，各用 33 秒和 35 秒。两轮各过 4,113 项 Python 测试、1,509 项桌面单测和 22 项发布测试。两套 Ubuntu 每轮各过 212 项 X11 与 4 项 Wayland，22.04 另过 7 项 Mutter。两次的 123 项桌面输出清单和应用归档摘要都与[公开下载复核](releases/v1.0.0-alpha.1.p1.9.10-checks.md)相同。公开包本身的升级和真实行情由发行候选验证。

集成推送上传 254 字节的预检压缩件，独立检查仅含一份 142 字节文本。24.04 作业已完成而 22.04 还在运行时，用查询脚本读到的上次成功推送仍是 [53191174793](https://github.com/agtaguero/Stock/actions/runs/53191174793)。[22.04 作业](https://github.com/agtaguero/Stock/actions/runs/53201074401/job/164757321907)成功后，再次查询才读到 53201074401 和对应的两组指纹。

## 先复算离线性能页

[离线复盘工作流](../.github/workflows/offline-pages.yml)在 Ubuntu 24.04 上检出提交后，先用系统 Python 3.12 从压缩记录重新计算[两轮八小时报告](evidence/p19/performance.md)。通过后再准备 Node、桌面依赖、浏览器与中文字体。该步骤独立执行，无需下载依赖或取得集成分支的摘要。未调整桌面构建、22.04 虚拟机或安装验证。

在仓库根目录运行 `python3.12 -EBS -m tests.performance.inputs_page`。这些参数会忽略 Python 环境变量，禁用字节码写入和第三方包。命令核对八份原记录与两份汇总，重新生成的内容必须与提交的 HTML 逐字节相同。不会回写。使用 22.04 时可用项目已有的 Python 3.12 运行。共享统计代码只在执行 HTTP 测量时加载客户端。

在临时副本上逐项改变一处，再恢复。一次本地试验的用时见下表，包含启动 Python，单位秒。同机还有四组长测，不能据此推算 GitHub 作业节省时间。

| 两轮报告输入 | 退出码 | 用时 |
| --- | ---: | ---: |
| 完整副本 | 0 | 0.531 |
| 缺第一轮的一份记录 | 1 | 0.228 |
| 压缩文件缺末尾两字节 | 1 | 0.226 |
| HTML 多四个字节 | 1 | 0.500 |
| 恢复原件 | 0 | 0.792 |

故障时均未改写页面。独立的离线浏览器检查仍须重开实际文件并验证交互与外部请求。

在[首个实测作业](https://github.com/agtaguero/Stock/actions/runs/53202289572/job/164751988567)中，检出后用 1 秒完成原有八份记录的核对，随后准备 Node 和依赖。浏览器断网操作仍覆盖 18 个打包页面、32 份下载文件和 20 种导航布局。运行器按整秒记录步骤。

[对照页](evidence/p19/performance/process-split.md)增加独立命令 `python3.12 -EBS -m tests.performance.role_page`，按同样方法核实四份分组记录。在临时副本上，缺件、压缩文件末尾缺两字节、页面多四字节分别在 0.396、0.163、0.639 秒内以 1 退出。原件与恢复后的副本均通过。

### 两轮分进程复算

在[四组报告合入后的作业](https://github.com/agtaguero/Stock/actions/runs/53210220632/job/164777113209)中，检出后用 1 秒完成两项复算的核对，随后准备 Node 和依赖。浏览器断网操作仍覆盖 18 个打包页面、32 份下载文件和 20 种导航布局。另打开分进程对照的独立文件，核对 448 种显示组合和 4 项摘要。运行器按整秒记录步骤。

[两轮分组页](evidence/p19/performance/process-reverse.md)把分组复算扩展至八份记录。在临时副本上，缺件、压缩文件末尾缺两字节、页面多四字节分别在 0.110、0.117、1.194 秒内以 1 退出。原件与恢复后的副本均通过。

## 只改一组的远程复验

使用同一个[集成提交](https://github.com/agtaguero/Stock/commit/89393f4284dc50e2f7e6fc388baebd0930777852)。从它建立两个短分支，每个分支只改一个测试文件。待集成推送在两套系统都成功后，用相同选项分别手动运行应用工作流。不启用行情抽样、升级或生产服务。时长按运行器步骤起止时间计算，单位为秒。

| 变更 | 查询 | 预检 | 合计 | Python 与桌面 | 24.04 作业 | 22.04 |
| --- | ---: | ---: | ---: | --- | ---: | --- |
| [集成推送](https://github.com/agtaguero/Stock/commit/89393f4284dc50e2f7e6fc388baebd0930777852) | 0 | 33 | 33 | 均执行 | [1412](https://github.com/agtaguero/Stock/actions/runs/53210220696/job/164777113238) | [通过](https://github.com/agtaguero/Stock/actions/runs/53210220696/job/164785704955) |
| [仅 Python 测试](https://github.com/agtaguero/Stock/commit/937f2f61e593c6d91f38bbb4017c6e195cb0d279) | 3 | 11 | 14 | 执行 Python，复用桌面 | [1360](https://github.com/agtaguero/Stock/actions/runs/53215639265/job/164794314204) | [通过](https://github.com/agtaguero/Stock/actions/runs/53215639265/job/164802333450) |
| [仅桌面测试](https://github.com/agtaguero/Stock/commit/e73e39d4a2a714c9fc4fa80b2816a1e8edbead9d) | 1 | 33 | 34 | 复用 Python，执行桌面 | [1554](https://github.com/agtaguero/Stock/actions/runs/53215646394/job/164794332589) | [通过](https://github.com/agtaguero/Stock/actions/runs/53215646394/job/164803506756) |

两个分支都找到运行 [53210220696](https://github.com/agtaguero/Stock/actions/runs/53210220696)。每次有一组指纹命中，另一组静态命令全部执行。仅改 Python 时，日志中有 Ruff 的两条命令与 Pyright，没有前端静态检查命令。仅改桌面时，日志中有格式、类型和 13 条页面复算命令，没有 Ruff 或 Pyright。三轮均核对 22.04 样例清单、加载行情模块、检查前后端协议。三轮的两套 Ubuntu 各自通过 212 项 X11、4 项 Wayland，22.04 另有 7 项 Mutter。每轮均核对 123 个桌面文件，归档摘要与 P1.9.10 相同。

计入查询后，两次预检分别用时 14 秒和 34 秒。单看这两次，前者比集成推送短 19 秒，后者反而长 1 秒。两次都按预期只复用一组，只有前一次观察到预检耗时缩短。不同运行器的负荷、依赖和系统状态会影响耗时。

仅改 [Python 测试](https://github.com/agtaguero/Stock/blob/937f2f61e593c6d91f38bbb4017c6e195cb0d279/tests/integration/test_ci_preflight.py)时通过 4,124 项 Python 测试。用实际文件计算两组指纹，覆盖只改文档、Python 文件改名、改动桌面文件、两边都改、摘要缺失和截断。即使两组指纹都可用，协议检查失败也不能输出成功记录。

仅改[桌面归档测试](https://github.com/agtaguero/Stock/blob/e73e39d4a2a714c9fc4fa80b2816a1e8edbead9d/tests/platform/desktop-archive.test.mjs)时通过 4,118 项 Python 测试。先从构建目录直接运行命令，再从其他目录显式传入构建目录，两次验证同一份模拟归档。路径含中文、空格、井号和百分号。另核对七个元数据字段缺失、变更，以及等长二进制内容不同。两轮都完成 1,509 项前端单测与 22 项发布测试。

本地在同一克隆也各自只执行变动的一组。Python 分支推送总耗时 25.254 秒，桌面分支 43.654 秒。时间包括 Git 操作、临时目录、静态检查及推送，与上表口径不同。以上各项只记录一次，不能从预检耗时推算整次作业节省的比例。
