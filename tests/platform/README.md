# Ubuntu 图形会话复验

这些检查都用安装版、普通用户和独立测试数据。推荐在可丢弃的 Ubuntu 24.04 amd64 测试系统运行。先按[运行手册](../../docs/running.md)安装桌面包，准备 Node.js 24、pnpm 和锁定的测试依赖。无需行情账号、模型密钥或个人自选。实验用软件绘制，不能推断物理显示器延迟和硬件加速效果。

## 没有 X11 的原生 Wayland

需要 Weston 13、D-Bus 与中文字体。以下命令在临时目录运行一个无显示器的 Weston 实例。退出后销毁实例与专用套接字。

```bash
pnpm install --frozen-lockfile
GUANCHAO_APP=/opt/guanchao-stock/guanchao-stock dbus-run-session -- bash tests/platform/wayland.sh
```

[GitHub Actions](../../.github/workflows/application.yml)用这条路径复核主窗可见、跟随窗、锁时间窗、同一服务和重开。若 Electron 仅载入网页而未映射窗口，测试会失败。

## 原生输入法和辅助功能

[桌面复验脚本](desktop-input.sh)需要额外的 Ubuntu 软件包，可在测试环境预装。脚本本身不依赖下载。建议保留 Chromium 沙箱和系统默认权限，不以 root 运行桌面。

```bash
sudo apt install xvfb xauth xdotool xclip weston wayland-utils xwayland dbus-x11 \
    openbox ibus ibus-gtk3 ibus-libpinyin python3-gi python3-pyatspi at-spi2-core
bash tests/platform/desktop-input.sh
```

1. 脚本为各次测试建临时 HOME、XDG 运行目录、D-Bus、Xvfb 显示与输入环境。原生 Wayland 和 XWayland 使用嵌套的 Weston。脚本验证自己的窗口和进程，[AT-SPI 检查](read_atspi.py)只返回两个布尔值。
2. 在三种会话的真实应用窗口核对 35.58 元，再回看 10:32:59。系统辅助功能树必须含澄远动力、35.37 元、该时刻与 5,598 手。前进一步显示 5,642 手，退出后恢复原时间。
3. X11 实验先选白杉光学。在私有显示中发送 Ctrl+K，经系统剪贴板粘贴并核对首条结果。然后键入 `dongli`，等到组字开始，空格选中「动力」，核对组字结束和当前股票保持不变。回车后才切换到澄远动力。
4. 每种会话须输出 `atspi-time`、`replay`、`closed`，X11 还须输出 `native-shortcut-clipboard` 和 `ime-commit`。缺依赖、缺桌面、无组字、错股、读数不符或超时均按失败处理。可在日志中仅保留以 `{"mode":` 开头的结果行，避免公开系统日志。

真实键盘、触控板、混合缩放、辅助技术的实际朗读与多屏拔插仍需[按原矩阵复测](../../docs/p0-acceptance-1.0.0.md#platforms)。本脚本不在用户当前显示会话里模拟按键。

## 两个虚拟输出与混合缩放

[独立输出测试](wayland-outputs.sh)需要 Sway 1.9、Xvfb、xauth 与 dbus-run-session。为保证有系统指针，脚本只将私有 Xvfb 用作 Sway 的两个虚拟输出。Electron 使用原生 Wayland，测试会话禁用 XWayland。调用者的桌面、D-Bus、输入和配置不参与。

```bash
sudo apt install sway xvfb xauth dbus-daemon
bash tests/platform/wayland-outputs.sh
```

- 使用 1800 × 1200 的 1 倍主输出与 3200 × 2100 的 2 倍副输出。对「跟随主窗」「锁定证券」「锁定时间」分别移动副窗，在第二个输出上切换 2 倍、1.25 倍、2 倍，再移回第一个和第二个。每一步核对实际 DPR 和图表的两层画布。
- 主窗换到白杉光学 10:32:59，停用副输出。检查 Sway 窗口所在的输出和工作区可见性、Electron 识别的屏幕数与比例。再聚焦该工作区，核对两个窗口各自的股票、时间及共有的服务实例。通过本次会话自己的 Sway 指针点击北榆食品，核对浏览器收到的坐标、事件目标和更新后的股票。
- [脚本](wayland-outputs.mjs)在切换后留出 3 秒观察缩放通知。`afterRemoval` 表示现有窗口的绘制比例，`reopened` 是重开后的值。代码 0 表示全部通过，2 表示功能检查通过但发现比例残留，其他非零状态需要查看首个失败点。不能用重开后的值覆盖原结果。
- 这组测试需要完整的虚拟显示和合成器，区别于 CI 中的 Chromium 设备仿真与单显示 Weston 验证。实际桌面环境、插拔与图形加速仍需分别测量。
