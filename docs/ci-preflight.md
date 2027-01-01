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
| 22.04 样例清单、行情模块加载、前后端协议一致性 | 每个提交都执行。工作流在下载依赖前先核对样例清单 |
| Python 格式、静态规则与类型 | 仅当 Python 输入和工具指纹都一致时可复用 |
| 桌面格式、TypeScript 类型与离线单页逐字节重建 | 仅当桌面输入和工具指纹都一致时可复用 |
| 完整测试、打包、安装、升级回退、交互及发布验证 | 各自按原工作流条件执行，不复用预检结果 |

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
