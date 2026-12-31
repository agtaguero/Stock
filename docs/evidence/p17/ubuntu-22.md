# 观潮 P1.7.1 在 Ubuntu 22.04 和 24.04 上共用一个安装包

适用于 64 位 Intel 或 AMD 桌面。运行 `dpkg --print-architecture` 应显示 `amd64`。本次没有构建 ARM64 包。P1.7.1 是兼容性预览，沿用 P1.7 的界面、功能和第 4 版数据库。

## 安装

用 [P1.7.1 的成功构建](https://github.com/agtaguero/Stock/actions/workflows/application.yml?query=branch%3Afeature%2Fubuntu-22) 或本次提供的试用包。先在原应用里[备份](../../running.md#备份与恢复)，再退出旧窗口和后台。在完整试用包的解压目录执行以下命令。单独下载桌面包时请按[单文件校验步骤](../../running.md#第一次使用)操作。

```bash
sha256sum --check --strict SHA256SUMS &&
  sudo apt install ./guanchao-stock-p1-1.0.0-alpha.1.p1.7.1-linux-amd64.deb &&
  guanchao-stock-p1
```

安装时 Ubuntu 可能联网补齐中文字体和桌面依赖。请用普通用户启动。桌面已经包含后台，无需另装 Python、Node.js 或服务器。首次打开后点「体验演示」，选择澄远动力并切换到「日 K」。

![Ubuntu 22.04.5 虚拟桌面上的观潮，澄远动力的日 K 和盘口均为演示数据](ubuntu-22-candles.png)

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
| 独立后台 | 和内置后台逐文件一致，HTTPS 鉴权与 5,796 行复算通过 | 同左 |
| 虚拟 X11 桌面 | 67 项通过 | 67 项通过 |
| 无 X11 的 Wayland | Weston 9，4 项通过 | Weston 13，4 项通过 |
| 九个导入样例 | 5 个保存版本，核对完成后任务空闲 | 同左 |

[后台测试](../../../infrastructure/packaging/verify_server.py)先拒绝无凭据请求，再核验服务身份，写入日线、重读 Parquet 文件，并核对批次、摘要和三个演示收盘价。[桌面测试](../../../tests/e2e)覆盖看盘、窗口联动、重开、搜索、日线、核对、提醒、备份及独立服务。[Wayland 测试](../../../tests/platform/wayland.sh)另查多窗、研究报告重开、窄窗键盘操作和跨 22 轮历史翻阅。

本地容器限制 Chromium 创建命名空间，直接运行默认命令会被内核拒绝。上述桌面回归使用专用容器测试设置和软件绘制。[GitHub Actions](../../../.github/workflows/application.yml)在两个 Ubuntu 运行器另用[无参数启动检查](../../../tests/platform/ubuntu-launch.sh)，确认出现可见主窗和新建本机数据库，并在交互测试中检查渲染进程沙箱。结果以相应提交的运行记录为准。安装包未关闭沙箱。尚未在实体电脑验证显卡、休眠唤醒、输入法或多屏热插拔。

### 双屏与缩放

在 22.04 的 Sway 1.7 中，关闭私有虚拟副屏后，从主窗找回副窗。跟随主窗、锁定证券、锁定时间三种模式分别做 100% 和 200% 之间的四种组合，[12 组测试](../../../tests/platform/README.md#ubuntu-2204-的-sway-17)均能找回副窗，保留证券和时间，并准确点到另一行自选。

另测从 200% 副屏回到 125% 主屏，倍率检查失败。Sway 的配置显示 1.25，`weston-info` 读取到的 `wl_output` 倍率为 2，没有列出分数缩放协议。Electron 在副屏关闭前后均读到 2。使用这一版本的 Sway 时可先选择 100% 或 200%。此项没有覆盖 Ubuntu 默认的 GNOME 桌面。

## 升级和还原

在 22.04 的独立测试目录保存演示自选和单次提醒，关闭程序，使用 APT 卸载后重新安装同一份 P1.7.1。命令随卸载消失，重装后程序文件与原构建一致，数据库标识、自选分组和提醒与卸载前一致。操作前仍建议另存备份。

在 24.04 的空白个人库里保存一只演示自选和一条 35.60 的单次提醒。使用 APT 从 P1.7 升到 P1.7.1，重开后数据库标识、分组和提醒均保持一致。在[另一份临时库](../../../tests/platform/local-upgrade.mjs)中保留两版日线，升级后增加第三版，从新备份恢复出三版。用升级前备份和旧程序另行恢复出原来的两版。

## 本次本地构建的 SHA-256

[程序与打包变更](https://github.com/agtaguero/Stock/commit/b903243f046549056b29a4d1628d87b71d295ec6)。以下摘要只适用于本次提供的文件。其他构建须核对同批清单。校验值可检查传输完整性，安装前仍须确认来源。

| 文件 | SHA-256 |
| --- | --- |
| guanchao-stock-p1-1.0.0-alpha.1.p1.7.1-linux-amd64.deb | `af13d982f24f69536d794ca9d0b3c8900660250e451eb41d98bc359a7b6ae886` |
| stock-server-1.0.0-alpha.1.p1.7.1-linux-amd64.tar.gz | `c0efad7585854a66e279455dad3d6f064211f4455f414188d8db30cfa51e88e1` |
