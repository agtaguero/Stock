# 观潮 P1.7.1 在 Ubuntu 22.04 和 24.04 上共用一个安装包

适用于 64 位 Intel 或 AMD 桌面。运行 `dpkg --print-architecture` 应显示 `amd64`。本次没有构建 ARM64 包。P1.7.1 是兼容性预览，沿用 P1.7 的界面、功能和第 4 版数据库。

## 安装

从 [GitHub Releases](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.7.1) 下载[桌面包](https://github.com/agtaguero/Stock/releases/download/v1.0.0-alpha.1.p1.7.1/guanchao-stock-p1-1.0.0-alpha.1.p1.7.1-linux-amd64.deb)，使用发布页上的校验与安装命令。已有资料请先[备份](../../running.md#备份与恢复)，再退出旧窗口和后台。如果下载的是完整试用包，请在其解压目录运行下列命令。

```bash
sha256sum --check --strict SHA256SUMS &&
  sudo apt install ./guanchao-stock-p1-1.0.0-alpha.1.p1.7.1-linux-amd64.deb &&
  guanchao-stock-p1
```

安装时 Ubuntu 可能联网补齐中文字体和桌面依赖。请用普通用户启动。桌面已经包含后台，无需另装 Python、Node.js 或服务器。首次打开后点「体验演示」，选择澄远动力并切换到「日 K」。

![Ubuntu 22.04.5 虚拟桌面上的观潮，澄远动力的日 K 和盘口均为演示数据](ubuntu-22-candles.png)

## GitHub Releases 实测包

[双系统构建记录](https://github.com/agtaguero/Stock/actions/runs/52898169218)对应提交 [e3c478d](https://github.com/agtaguero/Stock/commit/e3c478d285d11678f699266d1e35b4b354555af5)。两个系统都用普通用户无参数启动安装版，检查主窗和资料库，随后各通过 67 项 X11、4 项 Weston 测试及独立后台复算。22.04 另通过 7 项 Mutter 测试、IBus 拼音和系统辅助功能检查。

[公开发布记录](https://github.com/agtaguero/Stock/actions/runs/52907367498)直接使用该次构建，核对 ZIP 内部 35 项清单及公开下载的 4 个附件。[发布清单](https://github.com/agtaguero/Stock/releases/download/v1.0.0-alpha.1.p1.7.1/SHA256SUMS)中桌面包的 SHA-256 为 `8acd33a9571aa41301073735000c597cd7a3b5a4f6cd2cb9cb32cdff9d4549f7`。下文另列本地测试环境的记录。

另从公开链接下载桌面包，在干净的 Ubuntu 22.04.5 与 24.04.5 基础镜像分别用 APT 安装，只安装声明的必要依赖。两个环境的 769 个常规文件均与下载包一致，34 个原生文件所需的动态库都能解析。断开外网后用普通账号核对内置后台版本，再卸载应用。两个环境都保留原系统的运行库。

[独立虚拟机复验](https://github.com/agtaguero/Stock/actions/runs/52908950485)从发布页下载原始 ZIP，核对整个文件的摘要后，把包交给 Ubuntu 22.04.5 LTS 虚拟机。来宾系统使用 5.15.0-1116-kvm 内核和 glibc 2.35，桌面与独立后台的摘要都与发布清单一致。普通账号启动、5,796 行复算、67 项 X11、4 项 Weston、7 项 Mutter、9 份导入样例、IBus、辅助功能及卸载均通过。宿主为 24.04，测试没有使用容器专用参数。

## 旧包哪里不兼容

- 22.04 的 [libc6](https://packages.ubuntu.com/jammy/libc6) 为 2.35 系列。[P1.7 旧安装包](installed.md)要求 2.39，并依赖七个 24.04 使用的 `t64` 库名。22.04 在安装前即报告依赖不可满足。请直接下载新包，保留系统自己的软件源和核心库。
- 在相同的 22.04 环境里，旧后台可以报告版本号、响应启动握手，但准备历史批次时，DuckDB 加载随包的 `libstdc++.so.6` 失败，报缺少 `GLIBC_2.38`。P1.7.1 改用本机系统库，再跑相同批次返回 5,796 行。
- [桌面依赖](../../../infrastructure/packaging/deb.sh)允许两套库名，优先使用 24.04 的新名称。后台依赖 `libgcc-s1` 和 `libstdc++6`（GCC 12 起）。[打包检查](../../../infrastructure/packaging/check_abi.py)限制 ELF 导入的 GLIBC、GLIBCXX 和 CXXABI 版本，禁止再次附带构建机的这几份运行库。

## 本地安装实测

2026-12-31，两套 amd64 容器预装各自的系统依赖，断开容器外网，仅保留本机回环。用同一份未签名的 P1.7.1 桌面包和后台包。桌面按普通账号、独立临时用户目录运行，数据均为虚构。

| 项目 | Ubuntu 22.04.5 LTS | Ubuntu 24.04.5 LTS |
| --- | --- | --- |
| APT 安装 | 新装成功，glibc 2.35 | 由 P1.7 升级成功，glibc 2.39 |
| 安装文件 | 769 个普通文件和 1 个符号链接与构建目录一致 | 同左 |
| 动态库 | 34 个 ELF 文件的链接依赖均能解析，C 和 C++ 运行库来自系统 | 同左 |
| 独立后台 | 和内置后台逐文件一致，HTTPS 鉴权与 5,796 行复算通过 | 同左 |
| 虚拟 X11 桌面 | 67 项通过 | 67 项通过 |
| 无 X11 的 Wayland | Weston 9，4 项通过 | Weston 13，4 项通过 |
| 九个导入样例 | 5 个保存版本，核对完成后任务空闲 | 同左 |

[后台测试](../../../infrastructure/packaging/verify_server.py)先拒绝无凭据请求，再核验服务身份，写入日线、重读 Parquet 文件，并核对批次、摘要和三个演示收盘价。[桌面测试](../../../tests/e2e)覆盖看盘、窗口联动、重开、搜索、日线、核对、提醒、备份及独立服务。[Wayland 测试](../../../tests/platform/wayland.sh)另查多窗、研究报告重开、窄窗键盘操作和跨 22 轮历史翻阅。

本地容器限制 Chromium 创建命名空间，直接运行默认命令会被内核拒绝。上述桌面回归使用专用容器测试设置和软件绘制。[GitHub Actions](../../../.github/workflows/application.yml)在两个 Ubuntu 运行器另用[无参数启动检查](../../../tests/platform/ubuntu-launch.sh)，确认出现可见主窗和新建本机数据库，并在交互测试中检查渲染进程沙箱。结果以相应提交的运行记录为准。安装包未关闭沙箱。尚未在实体电脑验证显卡、休眠唤醒、输入法或多屏热插拔。

### Ubuntu 22.04 的中文输入与窗口操作

在 X11 下使用 [IBus 1.5.26 和智能拼音](../../../tests/platform/README.md#原生输入法和辅助功能)。选择白杉光学，按 Ctrl+K 打开搜索。先用系统剪贴板粘贴中文并核对结果，清空后用虚拟键盘键入 `dongli`。空格确认「动力」时仍显示白杉光学，回车才切到澄远动力。X11、XWayland、原生 Wayland 的系统辅助功能树均能读到 10:32:59 对应的 35.37 元和 5,598 手。

在 [Mutter 42.9](../../../tests/platform/README.md#没有-x11-的原生-wayland) 的无 X11 虚拟桌面另跑 7 项，包括重启恢复、回看、多窗联动、报告查询，以及同时加载 5,000 条演示报价和 5,000 根日 K 时搜索、添加与移除自选。7 项通过。此处只启动了合成器，未验证完整 GNOME Shell 会话。

### 双屏与缩放

在 22.04 的 Sway 1.7 中，关闭私有虚拟副屏后，从主窗找回副窗。跟随主窗、锁定证券、锁定时间三种模式分别做 100% 和 200% 之间的四种组合，[12 组测试](../../../tests/platform/README.md#ubuntu-2204-的-sway-17)均能找回副窗，保留证券和时间，并准确点到另一行自选。

另测从 200% 副屏回到 125% 主屏，倍率检查失败。Sway 的配置显示 1.25，`weston-info` 读取到的 `wl_output` 倍率为 2，没有列出分数缩放协议。Electron 在副屏关闭前后均读到 2。使用这一版本的 Sway 时可先选择 100% 或 200%。此项没有覆盖 Ubuntu 默认的 GNOME 桌面。

## 升级和还原

在 22.04 的独立测试目录保存演示自选和单次提醒，关闭程序，使用 APT 卸载后重新安装同一份 P1.7.1。命令随卸载消失，重装后程序文件与原构建一致，数据库标识、自选分组和提醒与卸载前一致。操作前仍建议另存备份。

在 24.04 的空白个人库里保存一只演示自选和一条 35.60 的单次提醒。使用 APT 从 P1.7 升到 P1.7.1，重开后数据库标识、分组和提醒均保持一致。在[另一份临时库](../../../tests/platform/local-upgrade.mjs)中保留两版日线，升级后增加第三版，从新备份恢复出三版。用升级前备份和旧程序另行恢复出原来的两版。

## 本次本地构建的 SHA-256

[程序与打包变更](https://github.com/agtaguero/Stock/commit/b903243f046549056b29a4d1628d87b71d295ec6)。以下摘要只适用于早期本地测试文件。GitHub Releases 下载的同名文件请使用上方发布清单。校验值可检查传输完整性，安装前仍须确认来源。

| 文件 | SHA-256 |
| --- | --- |
| guanchao-stock-p1-1.0.0-alpha.1.p1.7.1-linux-amd64.deb | `af13d982f24f69536d794ca9d0b3c8900660250e451eb41d98bc359a7b6ae886` |
| stock-server-1.0.0-alpha.1.p1.7.1-linux-amd64.tar.gz | `c0efad7585854a66e279455dad3d6f064211f4455f414188d8db30cfa51e88e1` |
