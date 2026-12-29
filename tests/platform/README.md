# Ubuntu 图形会话复验

这两项检查都用安装版、普通用户和独立测试数据。推荐在可丢弃的 Ubuntu 24.04 amd64 测试系统运行。先按[运行手册](../../docs/running.md)安装桌面包，准备 Node.js 24、pnpm 和锁定的测试依赖。无需行情账号、模型密钥或个人自选。实验用软件绘制，不能推断物理显示器延迟和硬件加速效果。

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
