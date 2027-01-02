# Ubuntu 图形会话复验

手动选择 `sample_first`，在[空白首页](first-live.mjs)从 24.04 按回车查沪市、22.04 点击查深市，各占一次。核对报价区和最新一根日线的日期、价格、根数、代码来源提示以及切面板时只带代码。仅输出是否通过、提示类型和计数。`capture_samples` 另用拦截后的合成数据。

[首页错误分类](home-check.mjs)供空白首页、收藏查询和手动刷新使用。只允许输出 11 项请求状态、12 项连接状态或本机页面核对失败。未知值输出 `unclassified`，该次检查仍失败。运行 `node --test tests/platform/home-check.test.mjs` 可在无网络时检查分类与日志范围。

桌面「模拟月报 → 第二路提醒 → 何时看到」和[离线页检查](p2-channel.mjs)使用相同的虚构计划。22.04 客户机在装包前另核对计划、逐笔、查看手记三张匿名表。离线检查同时覆盖两表和三表的换入、撤回与延迟读取。

**手动联网步骤共用等待记录。** [服务方说明](https://ashareapi.com/docs/endpoints/quote/)在问答中区分个人浏览和脚本调用。两台安装验收机分别按每分钟最多两次 A股数据 API 请求安排。只有手动开启相应选项才会联网。单查原价与前复权各算一次，原价与 TickFlow 互核只占一次 A股数据 API 请求。合查、市场分布各占一次，首页含一次刷新，和收盘概览各占两次。TickFlow 的名录、历史及指数不计入这家服务的次数。

[安装检查协调脚本](sample_window.py)按测试结束时刻保守记账，共享最近两次单调时钟值，留 62 秒间隔。测试失败即停止，无自动重发。计数仅限当前运行器的本次任务，不能推断出口网络上其他用户的用量或保证不会收到限流。用户手动查询仍受桌面与服务方限制。使用[模拟时钟](../integration/test_sample_window.py)核对两套系统共 32,768 种选项组合、强制中断和异常时钟。

手动勾选 `sample_factors` 时，按[两日因子规程](../performance/session-factors.md)另启安装版，在原价核完后逐张查两份因子表。每次检查只用两天日期、四份文件。使用同一服务，前后留独立的限流窗口，不截图或保存表格。

单独勾选 `sample_shift` 时，运行[两日收盘核对](../performance/session-shift.md)。不请求单股，按表的两个日期向发财树各取一次，前后均保留一整轮空闲间隔。普通构建和离线测试不会触发。

手动选择 `capture_samples` 可查看合成的 `background-desk.png` 和 `background-compact.png`。在「投研演练 → 通知演练 → 关窗与重连」分别模拟断网、撤权和重启。[五档宽度与两种主题](../../docs/evidence/p2/background.md)另验独立网页，关闭外网。

构建时可单独选择 `sample_close`。两套系统在[安装版](closing-live.mjs)各手动触发三次固定查询，先查一个历史指数，再查两类市场汇总。只记录结构和复核状态。`matched-session` 说明已核对同日三项差额，不表示三个点位一定相同。`unavailable` 说明日期或质量条件不足。截图只用[合成输入](../../docs/evidence/p19/market-close.md)。

这些检查都用安装版、普通用户和独立测试数据。推荐在可丢弃的 Ubuntu 22.04 或 24.04 amd64 测试系统运行。先按[运行手册](../../docs/running.md)安装桌面包，准备 Node.js 24、pnpm 和锁定的测试依赖。无需行情账号、模型密钥或个人自选。实验用软件绘制，不能推断物理显示器延迟和硬件加速效果。

## 两个系统复用同一包

### 下载后重新核对桌面资源

先按[发布规程](../../docs/ubuntu-releases.md)核对公开 `.deb` 的完整 SHA-256、版本和架构。可以在全新目录用 `dpkg-deb -x` 解包，无需安装或运行包内程序。在另一份干净的受测源码上使用对应的 Node 24、pnpm 和锁文件运行 `pnpm build`。请保留 pnpm 的依赖目录结构，部分模块的相对路径也会写进产物的注释。

在包含[核对脚本](desktop-archive.mjs)和锁定开发依赖的项目根目录执行。把两个路径分别换成解包目录和刚才构建的源码根目录。直接复查自己的安装版时，第一条参数可用 `/opt/guanchao-stock-p1/resources/app.asar`。

```sh
node --test tests/platform/desktop-archive.test.mjs
node tests/platform/desktop-archive.mjs "$extracted/opt/guanchao-stock-p1/resources/app.asar" "$built"
```

脚本用打包工具锁定的 ASAR 读取器，比对七项应用元数据、包内各文件 SHA-256 和所有 `out/` 文件的名称与字节。输出 `asarSha256` 表示整个资源包。另按相对路径升序，将 `out/` 内各文件的小写 SHA-256、两个空格、路径和换行依次连接后取 SHA-256，记为 `treeSha256`。这项复查只覆盖 Electron 应用资源。后台、运行时和整份安装包仍须按下方规则另验。

### 两套系统的安装与行情操作

开发版手动勾选 `sample_home` 后，[两套安装版](watch-live.mjs)各新建临时个人目录，从空页收藏两个固定代码。一次查询后用键盘核对两份日线，再手动刷新一次，展开相邻两次成功结果，逐只核对七项、日期选择、身份和清理。只保留数量和通过与否，不将相同计为新鲜。脚本排除截图和测试容器，不输出响应数据。普通构建不启用。

手动勾选 `sample_history` 时，[安装检查](quote-live.mjs)会复用同一份历史响应核对量额项的共同日期数、相等日数的范围、说明及逐日切换。匿名手动任务 `SH_ACTIVITY` 与 `SZ_ACTIVITY` 各向两个固定来源查一次，不输出行情、日期或正文。离线任务只加载[同一组模块](activity-runtime.mjs)和合成用例。见[范围与结果](../../docs/evidence/p19/day-activity.md)。

P1.9.11 两套系统从 P1.9.10 升级并用原备份回退。保留全量桌面检查，另在两套系统分别核验 16 个手动行情选项。示例与历史量额有合查专名，单查其一不能满足合查。首页取数后再用 [独立复算](interval-observe.ts) 核对区间，不额外查价。云端和通知复核不连接实际供应商。

P1.9.10 两套系统都从 P1.9.9 升级并用原备份回退，保留 P1.9.9 全部手动安装复核。24.04 安装后逐文件核对 ASAR。两版 Ubuntu 同包复测[缩窗切页](../../docs/evidence/p19/workspace-width.md)，覆盖 130% 字号的第一次切换和两档字号的临界宽度。

P1.9.9 两套系统都从 P1.9.8 升级并用原备份回退。保留上一版的手动安装复核，另选 `sample_shift` 和 `sample_factors`。24.04 手查 2026-12-30、31 的沪深收盘表和累计因子，22.04 手查 2026-12-29、30。核对共有、单边、方向变化及因子分组。盘后分时另核验七个起点的二十八个目标时刻。保持收费、消息外发和实盘操作关闭。

P1.9.8 两套系统都从 P1.9.7 升级并用原备份回退。保留上一版所有安装复核，另选 `sample_table`。24.04 手查 2026-12-31 的沪深收盘表，22.04 手查 2026-12-30。先查单股日线再按市场、收藏和代码筛选，对照同日四价和量额。首页快照分别核对空白与收藏入口。昨收对照另按日统计量额差异，记录分母和试算，不保存报价。

P1.9.7 两套系统都从 P1.9.6 升级再用原备份回退。沿用下列 P1.9.6 手查，另选 `sample_reference`、`sample_minutes`、`sample_snapshot`。用 24.04 核对沪市，22.04 核对深市。昨收和因子各发单独请求，分钟优先用 2026-12-30 这一天，不在列表时使用首个可选日，等待列表并复核选中值。先查个股快照，再核对同日原价。主日线次数纳入同一运行器的节流。服务拒绝或限流即停。没有向模型或通知提交行情。

P1.9.6 两套系统都要从 P1.9.5 升级并用原备份回退，复核空白首页、收藏首页、沪深合查、两家历史量额、千日与三对复权记录和收盘概览。手动选择 `installed_upgrade`、`sample_first`、`sample_home`、`sample_group`、`sample_history`、`sample_basis`、`sample_close`。千日对照步骤已包含两次完整历史查询，无需再开单独的千日检查。普通提交不调用外部服务。

P1.9.5 要求 22.04 和 24.04 同包通过 P1.9.4 升级与回退、千日行情、收盘概览、自选首页、沪深合查和两家历史量额检查。运行候选任务时同时打开 `installed_upgrade`、`sample_long`、`sample_close`、`sample_home`、`sample_group`、`sample_history`。两版系统分查沪、深固定样例，普通推送仍只运行离线检查。

P1.9.5 后的开发版加 `sample_basis`，手动启用时已包含 `sample_long`。每套系统从空配置开始，24.04 查沪，22.04 查深。沿用[同一组固定日期](basis-windows.mjs)，在千日两次查询后点三次对照。前两次窗口对照检查完毕后，等 62 秒再查最后一次。前后均按两个匿名名额隔离，保留完整的等待窗口。独立的三对日期检查也用[同一限频程序](basis-windows.mjs)。不记录价格、错误内容、截图。普通推送不发查询。

候选 P1.9.4 同时打开 `sample_close` 与 `sample_long`。分别用两个系统的安装版手动查询[收盘概览及已查指数](../../docs/evidence/p19/market-close.md)和[千日行情](../../docs/evidence/p19/long-history.md)，不使用个人配置。独立运行的同日校验以日志所写匹配状态为准。

P1.9.4 的[启动预备实验](../../docs/evidence/p19/early-start.md)在两个系统上增加[桌面后台管道](early_desktop.py)和[单实例](ubuntu-launch.sh)检查。启动计时只在两台独立 24.04 运行器上进行。

将同一份试用包解压至空的 `release/`，核对清单，按[运行手册](../../docs/running.md)安装。切到这批构建对应的提交，以普通用户运行。验证脚本只读系统安装目录，临时解压独立后台需要约 340 MiB。

```bash
(cd release && sha256sum --check --strict SHA256SUMS)
bash tests/platform/ubuntu-package.sh release
bash tests/platform/ubuntu-launch.sh
export GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' pnpm test:e2e
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/local-examples.mjs
```

安装核验脚本读取 `/etc/os-release`。自动测试给第二个参数传入预期版本 `22.04` 或 `24.04`，系统不符即失败。日志记录实际系统、glibc 和两个安装文件的 SHA-256，方便跨系统核对。

脚本校验菜单、沙箱权限及版本，逐文件对照独立后台与桌面内置后台。再用临时证书验证登录和拒绝路径，并写入、重读、复算 5,796 行演示日线。仅运行 `--version` 或健康查询不会加载完整的计算依赖。启动核验脚本在独立虚拟屏幕用普通账号直接运行安装命令 `/usr/bin/guanchao-stock-p1`，不传任何参数，同时检查主窗已映射和默认路径已生成资料库。结果见[兼容记录](../../docs/evidence/p17/ubuntu-22.md)。

## 在独立虚拟机复测 22.04

[应用工作流](../../.github/workflows/application.yml)构建一次后，24.04 与 22.04 [并行验收](../../docs/ci-diagnostics.md#双系统并行验收)。22.04 作业在独立的 24.04 运行器上使用固定提交的 Canonical setup-lxd 和 LXD 5.21 稳定通道。[启动脚本](../../infrastructure/development/jammy-vm.sh)用 KVM 启动 Ubuntu 22.04 amd64 虚拟机，核对系统、虚拟化类型和 glibc 2.35。向来宾复制已锁定的测试依赖、Node、样例、核验脚本与下载的构建文件。无宿主目录挂载，来宾内无需 GitHub 凭据。手动行情另用干净环境安装同一份包，顺序执行两套系统的核对。

在虚拟机安装应用前，逐字节核对[五分钟模板](../../docs/evidence/p19/five-minute-template.csv)、[同分样本](../../docs/evidence/p2/tied-sample.csv)和[首批观察表](../../docs/evidence/p2/cloud-trial.csv)等固定样例。[清单测试](../integration/test_jammy_inputs.py)扫描桌面端到端用例中直接使用的 CSV 路径，核对位于公共样例目录之外的文件是否逐项列出。

[22.04 检查脚本](jammy-check.sh)在虚拟机和原 22.04 运行器上复用相同的安装、默认启动、X11、Weston、Mutter 和 IBus 测试。虚拟机完成测试后单独计算桌面和后台的摘要。宿主先对照文件，发布时再按[发布要求](../../docs/ubuntu-releases.md)核对同一轮构建的记录。安装和卸载只在测试系统执行。手工复验个人电脑时使用上方的单项命令，无需安装 LXD。

## 没有 X11 的原生 Wayland

需要系统自带的 Weston 9（22.04）或 Weston 13（24.04）、D-Bus 与中文字体。以下命令在临时目录运行一个无显示器的 Weston 实例。退出后销毁实例与专用套接字。

```bash
pnpm install --frozen-lockfile
GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1 dbus-run-session -- bash tests/platform/wayland.sh
```

[GitHub Actions](../../.github/workflows/application.yml)用这条路径复核主窗可见、跟随窗、锁时间窗、同一服务和重开。若 Electron 仅载入网页而未映射窗口，测试会失败。P1 同时测试七项授权、窄窗撤回和跨 22 轮历史查询。X11 另用 `x11-utils` 的 `xprop` 读取[实际窗口标识](../e2e/platform.spec.ts)，对比安装后的菜单文件。

在 22.04 上另测 Mutter 42。使用一个 1728 × 1080 的虚拟输出，关闭 XWayland，软件绘制，并增加重启后自选与提醒、四个回看时刻和五千条报价与日 K 的交互。该会话未运行 GNOME Shell。

```bash
sudo apt install mutter libgl1-mesa-dri
GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1 dbus-run-session -- bash tests/platform/wayland.sh mutter
```

## 原生输入法和辅助功能

[桌面复验脚本](desktop-input.sh)需要额外的 Ubuntu 软件包，可在测试环境预装。脚本本身不依赖下载。建议保留 Chromium 沙箱和系统默认权限，不以 root 运行桌面。

```bash
sudo apt install xvfb xauth xdotool xclip weston xwayland dbus-x11 \
    openbox ibus ibus-gtk3 ibus-libpinyin python3-gi python3-pyatspi at-spi2-core
command -v weston-info >/dev/null || sudo apt install wayland-utils
bash tests/platform/desktop-input.sh
```

22.04 的 Weston 9 自带 `weston-info`，24.04 用 `wayland-utils` 提供的 `wayland-info`。[启动脚本](weston-session.sh)按 Weston 版本选择虚拟输出和渲染参数。

1. 脚本为各次测试建临时 HOME、XDG 运行目录、D-Bus、Xvfb 显示与输入环境。原生 Wayland 和 XWayland 使用嵌套的 Weston。脚本验证自己的窗口和进程，[AT-SPI 检查](read_atspi.py)只返回两个布尔值。
2. 在三种会话的真实应用窗口核对 35.58 元，再回看 10:32:59。系统辅助功能树必须含澄远动力、35.37 元、该时刻与 5,598 手。前进一步显示 5,642 手，退出后恢复原时间。
3. X11 实验先选白杉光学。在私有显示中发送 Ctrl+K，经系统剪贴板粘贴并核对首条结果。然后键入 `dongli`，等到组字开始，空格选中「动力」，核对组字结束和当前股票保持不变。回车后才切换到澄远动力。
4. 每种会话须输出 `atspi-time`、`replay`、`closed`，X11 还须输出 `native-shortcut-clipboard` 和 `ime-commit`。缺依赖、缺桌面、无组字、错股、读数不符或超时均按失败处理。可在日志中仅保留以 `{"mode":` 开头的结果行，避免公开系统日志。

真实键盘、触控板、混合缩放、辅助技术的实际朗读与多屏拔插仍需[按原矩阵复测](../../docs/p0-acceptance-1.0.0.md#platforms)。本脚本不在用户当前显示会话里模拟按键。

## Orca 朗读文字

在上面的测试环境再安装 Orca 46.1 和 Speech Dispatcher。用单独的普通测试用户运行，该用户当前不能有其他 Orca 进程。脚本仅在临时 HOME、Xvfb、D-Bus 与私有辅助功能总线上运行，不接管已有读屏会话。

```bash
sudo apt install orca speech-dispatcher
bash tests/platform/orca-speech.sh
```

[启动脚本](orca-speech.sh)选用静音输出模块 `sd_dummy`，关闭页面首次加载时的自动全文朗读。先将焦点移到月亮时间轴、自选股、详情栏，再由系统方向键逐行浏览。用 Tab 离开读屏浏览位置，前进一秒后重复上述操作。演示日期为 2026-12-29。

| 时间 | 自选行应该朗读 | 浏览到的说明与成交量 | 不应出现 |
| --- | --- | --- | --- |
| 10:32:59 | 澄远动力 DEMO01，35.37 元，截至 10:32:59 | 这一分钟还没收齐，10:32 起已收到 5,598 手 | 5,642 手 |
| 10:33:00 | 澄远动力 DEMO01，35.37 元，截至 10:33:00 | 这一分钟刚收齐，10:32 这一分钟成交 5,642 手 | 5,598 手 |

[检查程序](read-orca.mjs)等 Orca 退出且日志写完后，只读取 `SPEECH OUTPUT` 条目。要求两段时间轴、自选、分钟状态及带单位的成交量按序出现，检查另一段的量没有混入。成功输出 `orca-speech-10:32:59` 和 `orca-speech-10:33:00`。不对外输出或保存原始读屏日志。换用其他版本、语言和布局可能改变逐行浏览位置，失败需核查原始现场。此项不涵盖实际发音、语速、被打断后的听感或完整键盘可达性。

### P1 授权选择和撤回

```bash
bash tests/platform/orca-speech.sh --research
```

加上 `--research` 后，脚本先完成两个行情时点的朗读检查，再按 `Ctrl 2` 切到团队。读屏浏览光标可能仍在上个页面。直接将 DOM 焦点跳到「研究后台」时，本次 Ubuntu 测试可以读到对话框名称，却可能漏报入口按钮。脚本先定位相邻的团队简报，再以系统 `Shift+Tab` 进入该按钮，逐项检查按钮与操作提示。

[核对程序](p1-speech.mjs)用系统 Tab 依次确认七个开关都读作关闭。只打开研究，核对“只保存”后未排队、“启动演练”和“暂停 A 队”。到撤回时，要求先读出“原计划随即结束”“排队任务取消”“迟到回执只核账”，再读出确认按钮和撤回结果。同时查后台，确认只保存未创建任务，撤权已生效，未发生外发和真实费用。脚本用程序定位部分控件，不能代表纯键盘全路径通过。

## 两个虚拟输出与混合缩放

[独立输出测试](wayland-outputs.sh)需要 Sway 1.9、Xvfb、xauth 与 dbus-run-session。为保证有系统指针，脚本只将私有 Xvfb 用作 Sway 的两个虚拟输出。Electron 使用原生 Wayland，测试会话禁用 XWayland。调用者的桌面、D-Bus、输入和配置不参与。

```bash
sudo apt install sway xvfb xauth dbus-daemon
bash tests/platform/wayland-outputs.sh
```

- 使用 1800 × 1200 的 1 倍主输出与 3200 × 2100 的 2 倍副输出。对「跟随主窗」「锁定证券」「锁定时间」分别移动副窗，在第二个输出上切换 2 倍、1.25 倍、2 倍，再移回第一个和第二个。每一步核对实际 DPR 和图表的两层画布。
- 主窗换到白杉光学 10:32:59，停用副输出。检查 Sway 窗口所在的输出和工作区可见性、Electron 识别的屏幕数与比例。再聚焦该工作区，核对两个窗口各自的股票、时间及共有的服务实例。通过本次会话自己的 Sway 指针点击北榆食品，核对浏览器收到的坐标、事件目标和更新后的股票。
- [脚本](wayland-outputs.mjs)在切换后留出 3 秒观察缩放通知。`afterRemoval` 表示现有窗口的绘制比例，发现残留时点「重新适配副窗」，`fitted` 是按原证券、时刻和联动方式重新建窗的值。只有正确比例和首份画面均已确认时才会替换。再次核对指针、主窗、服务实例和窗口数量。`reopened` 是随后从主窗手动新开的值。代码 0 表示全部通过，2 表示功能检查通过但发现比例残留，其他非零状态需要查看首个失败点。不能用重开后的值覆盖原结果。
- 这组测试需要完整的虚拟显示和合成器，区别于 CI 中的 Chromium 设备仿真与单显示 Weston 验证。实际桌面环境、插拔与图形加速仍需分别测量。

### Ubuntu 22.04 的 Sway 1.7

在 22.04 的 Sway 1.7 测试环境中，向 X11 后端发送停用输出命令后，合成器仍报告两个活动输出。可以让 Openbox 在私有 Xvfb 会话中管理两块虚拟屏幕，再按标题找出第二块，用关闭操作让它离开。每次只测一种联动方式，应用仍只接入 Wayland。测试脚本会清除调用者的显示环境，另建临时桌面。

```bash
sudo apt install openbox xdotool x11-utils sway xvfb xauth dbus-daemon
for link in 跟随主窗 锁定证券 锁定时间; do
  for scale in 100-100 200-100 100-200 200-200; do
    GUANCHAO_TEST_CLOSE_OUTPUT="$link" GUANCHAO_TEST_RECALL="$scale" \
      bash tests/platform/wayland-outputs.sh || exit 1
  done
done
```

`200-125` 可单独复查分数缩放。若合成器设为 125% 而 Electron 报告 2，检查保留失败。不要把该项计入整数缩放结果。

### 主窗找回副窗

[应用操作与限制](../../docs/evidence/p17/displays.md)。运行上述虚拟输出环境，使用 `GUANCHAO_TEST_RECALL=副屏百分比-主屏百分比` 选择单独的找回测试。与检查阅读位置的参数分开运行。主屏保持逻辑 1800 × 1200。每轮先将副窗移到 200% 的第二块屏，再切至指定倍率并停用该输出。即使比例相同也测试。

```bash
for primary in 100 125 200; do
  for secondary in 100 125 200; do
    GUANCHAO_TEST_RECALL="$secondary-$primary" bash tests/platform/wayland-outputs.sh || exit 1
  done
done
```

每次分别打开三种联动方式。输出记录原窗是否被裁切 `clipped`、左上角位置、原窗采样倍率和找回后的倍率。点击主窗清单中的「找回副窗」，核对证券、时刻、联动方式、两个画布的绘制比例、窗口是否完整移入主屏、主副窗数量、后台实例与开关。用合成器指针点击恢复后窗口的第四行。恢复前的倍率采样在主窗开始操作前取得，0 表示两张画布尚未同时与窗口比例匹配。常规输出测试另行等待三秒。CI 另覆盖 100% 到 100% 及 200% 到 125%。

[两扇副窗测试](../e2e/platform.spec.ts)在独立测试进程中模拟移除通知，验证逐窗选择、拒绝越权请求、弹层期间不替换和失效编号不可重用。它单独核对交互，物理位置以虚拟输出脚本为准。

## P0 和 P1 同时启动

[双版本检查](p1-side-by-side.mjs)需要 Node 24、pnpm 已安装的 Playwright、dpkg-deb 和独立图形会话。只使用自己构建或经核对的离线测试包。在两份源码各自完成 `pnpm dist:linux` 后，从 P1 工作树执行以下命令，把第一个文件名改为 P0 产物的实际路径。

```bash
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node tests/platform/p1-side-by-side.mjs \
  ../p0/release/guanchao-stock-1.0.0-alpha.1-linux-amd64.deb \
  release/guanchao-stock-p1-1.0.0-alpha.1.p1.4-linux-amd64.deb
```

脚本在临时目录分别解包，核对包名、启动入口与所有非目录路径。两个程序共用同一个空白用户目录，均不设置 `GUANCHAO_HOME`。P1 离线研究时在 P0 切股，确认两份报告、不同的服务与资料库标识。关闭 P1 后再次检查 P0 的股票和服务，并分别只读核对数据库版本。脚本结束时清理自己创建的临时目录。脚本本身不安装或卸载软件。

如果在专用环境已用软件包管理器安装了这两份包，可在上述第二个文件名之后追加 `--installed`。它会先查已安装版本，逐字节对照桌面可执行文件、应用资源包和独立服务入口，再启动实际的 `/opt` 安装路径。[Ubuntu 实装记录](../../docs/evidence/p1/README.md#installed)列出并行运行和移除后的检查。

## 从 P0 备份升级副本并回退

[跨版本脚本](p1-migration.mjs)使用 Node 24 和本机解压的两个独立服务。每次从空目录开始，用随机凭据在 `127.0.0.1` 临时端口检查隔离、备份和恢复。不会访问已经运行的服务或个人目录。两个路径须分别指向对应发行包内的可执行文件。

```bash
node tests/platform/p1-migration.mjs \
  ../p0-unpacked/stock-server/stock-server \
  ../p1-unpacked/stock-server/stock-server
```

- P0 设置两组临时自选和一条虚构提醒。在线备份后，交给 P1 在新目录还原，核查升级前的自动备份及自选内容。
- P1 有一笔 200 分的模拟待核项时，再做在线备份并恢复到另一目录。原服务与恢复服务同时运行。确认新副本已撤权、保留待核、只结账不采纳结果。原计划和费用明细不受影响。
- P0 尝试恢复 v4 备份时应拒绝并保持目标不存在。改用升级前的 v2 备份后，自选和提醒不变。所有测试目录均做数据库版本和一致性检查。此项使用本机临时回环连接，HTTPS 另由[桌面端到端测试](../e2e/research.spec.ts)验证。

- 将 P1.3 的 `stock-server` 可执行文件作为第三个参数，还会用旧版实际生成两份虚构报告和零费回执。原地从 v3 升到 v4 后，二次启动不重复备份。再取升级前的 v3 副本回退，逐项比对报告、账单、自选和提醒，核验恢复时撤销旧权限。

## 独立服务暂停执行再唤醒

在 Linux 上从 P1 工作树运行，参数是刚验证过的独立服务可执行文件。Node 24 和 `/proc` 必须可用。全程大约三分钟。

```bash
node tests/platform/p1-suspension.mjs ../p1-unpacked/stock-server/stock-server
```

[进程暂停测试](p1-suspension.mjs)和[跨版迁移](p1-migration.mjs)共用[临时服务启动程序](isolated-service.mjs)。每例创建独立空库、临时访问凭据和本机回环端口。它只给自己刚启动的子进程发信号，不接受 PID 或已有服务地址。用 `SIGSTOP` 在预留或模拟发出后暂停进程，读取该进程状态确认停止，等待 18 秒或 62 秒，再用 `SIGCONT` 恢复。

- 未授权后台时，前台窗口租约失效应暂停，未发预留释放，需明确继续。
- 已授权时，超过 15 秒的缺口应记录日志。未发计划释放后重新核权，已发结果不明时等待核账，不创建替代请求。
- 已超过一分钟有效期时，只核账。迟到的结果不能生成报告或开启下一轮。

此项能观察调度线程实际停顿的影响，不能覆盖机器断电、休眠唤醒时钟差异或远程连接中断。

## P0 与 P1.4 同场景画面对照

从仓库根目录在同一图形会话依次运行。需要两份安装包和至少 1440 × 900 的工作区。两组截图独立创建资料库，宽窗 1440 × 900，深色窄窗 426 × 750、字号 130%。[录制脚本](p14-views.mjs)会核对应用版本、关键标的与时间，并等字体、动画、临时提示和后续绘制完成。

```bash
mkdir -p tmp
export GUANCHAO_SHOTS="$(mktemp -d "$PWD/tmp/stock-pair-XXXXXXXX")"
GUANCHAO_APP=/opt/guanchao-stock/guanchao-stock node tests/platform/p14-views.mjs p0
GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1 node tests/platform/p14-views.mjs p14
```

先逐张检查并与[已保存画面](../../docs/evidence/p14/views)对照。下列命令从仓库中已审查的 13 对 PNG 打包，拒绝覆盖已有文件。它不会自动采用上面的临时截图。

```bash
node infrastructure/packaging/compare.mjs tmp/Stock-P0-vs-P1.4.html
```

直接用浏览器打开生成的文件即可离线翻页、并排和拖动比较。另可从工作树打开 [compare.html](../../docs/evidence/p14/compare.html)，保留同目录下的 `views/`。GitHub 代码浏览页只展示源码。演示操作与能力边界见[本轮记录](../../docs/evidence/p14/README.md)。

<a id="review17"></a>

## 4.1.1 与两份安装版

[14 组对照和验收范围](../../docs/evidence/p17/review.md)。从仓库根目录生成离线单文件，使用已审查的 41 张 PNG。命令检查文件名单、签名、尺寸与路径，拒绝覆盖。第二步可选，需要本机已安装 Chromium。若已有 Playwright 管理的浏览器，可省去 `CHROMIUM_BIN`。

```bash
mkdir -p tmp
node infrastructure/packaging/compare.mjs tmp/Stock-P1.7-review.html --review
CHROMIUM_BIN=/usr/bin/chromium node tests/platform/p17-review.mjs tmp/Stock-P1.7-review.html
```

[浏览器检查](p17-review.mjs)在离线上下文中装入打包后的内容。核对图片解码、拖动、键盘、缩放和第 11 组两步。用 320 至 1440 像素的 13 个宽度分别切换四种查看方式，检查控件、图框与菜单越界。可用 `GUANCHAO_SHOTS` 指向空目录保存预览图。

如需重拍，在装有 P0 和 P1.7 的图形会话另开两个临时目录。原型脚本仅接受[归档原件](../../docs/design/1.0.0/source/prototype-4.1.1.html)的 SHA-256，按走查、导航按钮和键盘操作，在第 11 组特意断言原件中存在的编号错误。两份安装版各用新库。P1.7 的测试检查该编号始终留在筛选结果内。

```bash
mkdir -p tmp
shots="$(mktemp -d "$PWD/tmp/review-XXXXXXXX")"
CHROMIUM_BIN=/usr/bin/chromium GUANCHAO_SHOTS="$shots/design" node tests/platform/p17-prototype.mjs
mkdir "$shots/desktop"
GUANCHAO_SHOTS="$shots/desktop" GUANCHAO_APP=/opt/guanchao-stock/guanchao-stock node tests/platform/p14-views.mjs p0 --review
GUANCHAO_SHOTS="$shots/desktop" GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1 node tests/platform/p14-views.mjs p17 --review
```

查看导出的 12 张原型和 33 张安装版画面。安装版中另存的四张 `*-intraday*.png` 是 14:32 的中间状态，未进入收盘画面对照。第 12 至 14 组无同状态的归档原型，P0 无样本操作，不为缺少的动作合成截图。逐张复查后再考虑更新仓库中的图片，打包命令不会读取临时目录。

<a id="minute17"></a>

## 从一分钟核到一整天

[格式说明与验证范围](../../docs/evidence/p17/minutes.md) · [文件核对](../../infrastructure/packaging/minutes/audit.mjs) · [页面制作](../../infrastructure/packaging/minutes/make.py) · [浏览器操作](p17-minute-page.mjs)

```bash
mkdir -p tmp
.venv/bin/python -m infrastructure.packaging.minutes.make tmp/Stock-P1.7-minutes.html
.venv/bin/python -m pytest -q tests/integration/test_minute_preview.py
CHROMIUM_BIN=/usr/bin/chromium node tests/platform/p17-minute-page.mjs tmp/Stock-P1.7-minutes.html
```

制作脚本拒绝覆盖。打包使用本地交易日历和演示时段，HTML 只内嵌代码、日历与虚构练习。测试先调用 [Node 文件检查](minutes.mjs)，再用应用日线读取器核对练习结果。最后一条命令需要本机浏览器，已有 Playwright 管理的 Chromium 时可省略 `CHROMIUM_BIN`。可用 `GUANCHAO_SHOTS` 指向空目录保存界面结果。跳过浏览器命令不能代替界面复核。

## 七份本机试用样例

P1.7 增加[第八份日线文件](../../docs/evidence/p17/examples/README.md)。在前七份样例的保存步骤之前打开 08，核对涨跌额和涨跌幅的提醒、缺前收时的显示，再关闭预览，验证零个版本。

从 P1.6 起，在干净的独立资料目录里测试[五份日线](../../docs/evidence/p14/examples/README.md)和[两份利润表](../../docs/evidence/p16/examples/README.md)。测试自动创建和关闭资料目录。先整表核对两个来源，再按实际公告日筛选损益。对同一条记录分别用元和万元核对五个字段，检查日期上界、换算前数据和锁定的单位。确认未写入日线库后保存五个日线版本，查找更正、重复导入和 80 根默认视野。未接触个人文件、真实账户、模型或外部服务。GitHub Actions 在打包后执行同一脚本。

```bash
GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1 \
  xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/platform/local-examples.mjs
```

如需保留画面，将 `GUANCHAO_SHOTS` 指向新建的空目录。这里只验证测试应用中的合成内容。日线入库前另用[压力测试的两组虚构利润表](../performance/statement-work.mjs)逐项核对 8,000 行，验证安装包与测试数据兼容。这一步不测时延或内存。

## 从第 4 版数据库升级与回退

[日线升级脚本](local-upgrade.mjs)的两个参数依次是从旧版和新版桌面包解压或安装的可执行文件。按[预览版本表](preview-version.mjs)允许从 P1.4 到 P1.9.11 按序升级。与较早的 24.04 包对照时请在 24.04 上复验。它只启动这两份程序与各自配套的后台。运行前先校验包的来源和 SHA-256。测试必须使用临时新库，没有输入个人资料目录的选项。

```bash
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/platform/local-upgrade.mjs \
  ../p14/opt/guanchao-stock-p1/guanchao-stock-p1 \
  /opt/guanchao-stock-p1/guanchao-stock-p1
```

1. 用旧版写入样例 01 和 02，关闭后用原后台创建备份。12 月 30 日的两个收盘价分别为 12.00 和 12.01 元。两条记录来源不同，互相之间没有更正关系。
2. 用新版打开相同目录。逐版比较原始回执、标的和日线的所有返回字段。新增样例 04 后再复读旧版，确认新收盘 12.02 元只修订第一份规范 CSV，前值是 12.00 元。
3. 将新备份还原到新空库，新版重新读到三个完整版本。另用旧版将升级前备份还原到另一个空库，核对原来两版。这个测试只验证用原备份回退，没有将旧程序指向变更后的库。

4. 从 P1.8 及以前升级到第 5 版时检查自动备份。从 P1.9 起相邻补丁逐个升级至 P1.9.11 时应保留原有的 B 队两次订阅和一次回放，不会重复做结构迁移。还原后副本标识应变更，两种渠道保持停用，历史仍可只读核对。

手动选择工作流的 `installed_upgrade` 后，[两套空白系统的安装检查](installed-upgrade.sh)另从 GitHub Releases 下载 P1.9.10，先比对固定的 SHA-256，再分别安装旧版、候选包、原版。每次检查 Chromium 沙箱、独立临时目录及随机引用。回退只用旧备份新建副本。随后按原流程重新安装和验证候选包。仅适用于一次性的 GitHub 托管镜像及其中的 22.04 虚拟机。

## 播放中短暂停顿

在 Linux 中安装依赖后，使用普通用户启动[专用脚本](playback-stall.mjs)。参数仅为测试后台可执行文件路径。脚本新建临时空库，直接订阅该子进程的演示数据流，暂停和恢复信号只发给它。无需桌面、外网、模型或现有数据库。用时约两分钟。

```bash
mkdir -p tmp
node --no-warnings tests/platform/playback-stall.mjs \
  /opt/guanchao-stock-p1/resources/backend/stock-server >tmp/playback-stall.jsonl
```

- 从 17:19:42 开始，每轮接收最后 18 笔。先做无停顿对照，再于收到第三笔后依次模拟 1,250、1,350、1,650、1,850、2,250 毫秒的后台停顿。停顿本身覆盖了原有的一秒等待，1,350 毫秒停顿约等于晚到 350 毫秒。最后一组有意跨过重新计时边界。
- 每轮检查数据集、逐笔序号、自然关闭、订阅归零、实例未替换、后台空闲、AI 和交易均关闭。结果每轮一行。以毫秒记录计划与测得的暂停时间、17 个到达间隔和相对第 3 笔的 15 个累计偏差。正值表示晚到，负值表示早到。计时包含实际调度和通信开销，用户态观察的到达间隔与后台安排的等待时间可能不同。
- 对比两份包时采用 A₁、B₁、B₂、A₂ 顺序，每次用全新空库。比较第 18 笔剩余偏差，另查最短间隔和完整恢复过程。保留跨周期重新计时和无停顿组。时延随机器变化，不将绝对毫秒数设为通用门槛。

## 从安装版验证本机模型

[操作脚本](offline-model.mjs)默认不连接任何服务。只在已准备好本机离线模型、明确不转发到网络的专用环境运行。测试使用全新临时资料库，检查初次披露和更正的金额，然后核对两处原文行号。不会上传本机文件、拉取权重或启动自动研究。它验证模型别名是否匹配，权重本身请按[模型与校验值](../../docs/evidence/p15/models.md#实测环境与复验)另验。

安装应用并准备好 Node 24 和项目依赖后，以普通用户运行。以下示例假设本机 llama.cpp 只加载 Qwen3 0.6B，使用别名 `stock-local`，已启用离线模式，端口 18161。

```bash
export GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/platform/offline-model.mjs --run-local llamacpp 06 18161
```

- 固定四个参数。第一个必须为 `--run-local`。第二个为 `llamacpp` 或 `ollama`。第三个 `06` 与 `17` 分别对应 `stock-local` 与 `stock-17`。Ollama 自动附加 `:latest`，必须在服务启动时关闭云功能。最后一项为 1024 至 65535 的本机端口。应用固定连接 IPv4 回环。
- 每个按钮测一次，从准备点击到检查成功或拒绝提示。首次请求可能包含模型载入。核验失败也记作失败，脚本不替模型重答。最后检查实例不变、自动研究与交易仍关闭、日线版本数为零。脚本不记录模型回复、用户目录和文件内容。
- 抄录金额、定位原文和全称辨认分别执行一次，只检查虚构样例的端到端操作。更换模型、配置或任务后需要重新核验。不能从这些测试的成功率推断复杂题或真实材料的可靠性。

## 副窗跨屏后的阅读位置

用同一套隔离的 Sway 虚拟输出执行阅读位置专项。该命令只在刚创建的合成器中改变虚拟输出，测试应用有独立的临时资料库。三种联动方式逐一执行。使用 130% 文字、1220 × 650 的副窗和「盘口」详情。

```bash
GUANCHAO_TEST_INSPECTOR_SCALE=1 bash tests/platform/wayland-outputs.sh
```

- 在 1 倍、1.25 倍及 2 倍间切换，检查 105 与 150 CSS 像素的滚动位置，允许小于 1 CSS 像素的取整偏差。主动滚回顶部后必须仍在顶部。
- 先移回保留屏再停用另一屏。其后重新启用外屏、移动窗口、在外屏上模拟拔屏并检查读数。最后重新连接，经过两屏再回到主屏。核对原有页面、证券、时刻、联动、两幅图层的像素比例和实际指针命中。切换股票后从顶部开始。
- 每种模式输出一条 `inspector` 记录。每个 `offsets` 子数组依次记录像素比例和阅读位置。`afterRemoval` 单独报告拔屏三秒后的比例。如果仍为 2，说明比例尚未自动恢复。阅读位置的通过条件不覆盖拔屏后比例自动恢复。后者请另跑上面的默认命令，仍保留退出码 2 和手动重建窗口的检查。

<a id="cash17"></a>

## P1.7 现金分派核对附件

[适用范围与公告](../../docs/evidence/p17/cash.md) · [核对逻辑](../../infrastructure/packaging/cash/audit.mjs) · [浏览器验证](p17-cash-page.mjs)

```bash
mkdir -p tmp
.venv/bin/python -m infrastructure.packaging.cash.make tmp/Stock-P1.7-cash.html
.venv/bin/python -m pytest -q tests/integration/test_cash_review.py tests/integration/test_minute_preview.py
CHROMIUM_BIN=/usr/bin/chromium node tests/platform/p17-cash-page.mjs tmp/Stock-P1.7-cash.html
```

使用未占用的输出路径。两个工具共用桌面交易日历与离线脚本打包方式。比较旧分钟页时，输出与已交付文件逐字节相同。核对附件的日线与公告输入始终在浏览器中操作。

Python 用十进制构造半分上下的 720 个例子。Node 以整数金额分别核对精确取整和两种分母。用 08、09 验证原始价格与桌面解析器相符。浏览器在 12 种宽度逐一打开三组练习，检查空值、错误文件、较早的读取晚到、清空后旧值回写、未复权标识和外部请求。只使用虚构练习。实际公告样本核对与这些自动测试分开记录。

## 按开市日核对周线

[核对步骤与数据口径](../../docs/evidence/p17/weekly.md) · [离线工具](../../docs/evidence/p17/weekly.html) · [虚构输入](../../docs/evidence/p17/examples/README.md)

```bash
.venv/bin/python -m pytest -q tests/integration/test_weekly_preview.py tests/integration/test_minute_preview.py
.venv/bin/python -m infrastructure.packaging.weekly.make weekly-check.html
cmp weekly-check.html docs/evidence/p17/weekly.html
```

- 脚本读取[桌面日历](../../services/market/import_calendar.py)。两页共用[单位、代码和量价约束](../../infrastructure/packaging/bars.mjs)，打包时内嵌脚本与哈希。检查生成文件与发布附件一致，日线输入另走一次应用的 `parse_daily`。
- [周线测试](weekly.mjs)覆盖逆序和换列、重复行、三日跨年周、五天全部 32 种取舍、未收盘、日期或单位错误、数量、金额、非零盘后提醒、缺少周表和导出字节。样例 12 保留 `freq` 列，将金额换成普通小数后也须被日线入口拒绝。按日线累计金额与周表打印值之差从 −600 到 +600 元逐元复核，验证小于、等于、大于半档三种情况。测试值均为合成数据。
- 手动复验可在断网环境切换五个示例，再用 11 和 12 两份文件导入。检查文件变更后旧结果和确认勾选一起清空。选择不完整周、切到短周，再检查窄窗和键盘焦点。保留本机文件即可，无需发送或上传。

## 分开核对累计和单季

在工程根目录重建[单季核对页](../../docs/evidence/p17/quarters.md)。输出路径须未占用。

```bash
.venv/bin/python -m infrastructure.packaging.quarters.make tmp/quarters.html
.venv/bin/python -m pytest -q tests/integration/test_quarter_preview.py
```

- [核对程序](../../infrastructure/packaging/quarters/audit.mjs)复用摘录助手的列名、证券与日期、计量单位和利润勾稽规则。跨单位先精确换算，按实际公告日严格早于截止日筛选。只对同一只证券同一自然年的合并累计拆分，不对每股收益相减。
- [合成测试](quarters.mjs)覆盖七行全部排列与取舍，检查公告同日、重复金额、单位等值、利润不平、前期后改、空值及十二位小数。由应用读取下载样例，对照三种表头与实际金额。另验页面脚本摘要与禁止外联的策略。
- 断网打开 HTML 后手动复查。B 截止日与 A 相同时旧结果应消失。改分季表的一分钱，检查差额方向。导入本机文件后须重新选择截止日和确认会计口径。选择文件后立即清空或切回示例，迟到的读数不能覆盖新选择。
