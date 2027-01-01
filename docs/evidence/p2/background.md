# 关窗、重连和迟到一秒的邮件证明

点「委托全程」可另试[同一笔模拟委托的两路收件](order-notices.md)。该入口独立核算获证时刻，不改变本页已有的五项场景。

点「送达还是获证」可以[对照同一档等待](notice-seconds.md)。点「收件顺序」可以[比较两封更正前后的邮件](inbox-order.md)。

点「回执配对」，逐份查看[后台重启时还缺什么](receipt-pair.md)。手机证明和邮件受理不能互相补齐。

[单文件演练](background.html) · [全部合成记录](background.json) · [事前约定](../../../tests/performance/background-notices.md) · [手机布局检查](https://github.com/agtaguero/Stock/actions/runs/53067849854) · [双系统安装检查](https://github.com/agtaguero/Stock/actions/runs/53068009193)

## 在桌面和手机上试用

从「投研演练 → 通知演练 → 关窗与重连」进入。也可把上面的 HTML 原文件存到手机本地，在支持本地脚本的浏览器打开。无需登录或填入手机号、邮箱。桌面和单文件页面各自从头计算样例，关闭后不修改个人订阅。

先在「关窗」选后台仍在运行，手机允许关窗继续，邮件只允许开窗投递。此时只有手机可交接。切到「重连未同步」，两路都停下。切换到「重连已同步」，再将手机许可关闭。本次不会把手机权限借给邮件。

![桌面中关窗状态下的两路许可](background-desk.png)

这里的**交接**只是在演练库记下一次尝试。尝试、对端受理、设备送达和本人阅读分别记录。没有安装常驻程序或向真实设备发消息。浏览器中的选项不会改变系统的登录启动和后台设置。

[手机宽度 390 像素的预览](background-light-390.png) · [窄窗查看两份回执](background-compact.png)

## 断网后先核对什么

选「断网补齐」。M9 和 M10 两天都在 09:30:00 发布首版，09:55:00 发布结束版，09:56:00 发布更正。两路预先订阅，首版发布时离线。第一次完整同步从最新版向前处理，过期和被取代的旧版只记历史。

| 第一次完整同步 | 两路在测试库中各交接什么 | 原因 |
| --- | --- | --- |
| 09:54:59 | 首版 | 结束版尚未发布 |
| 09:55:00、09:55:59 | 结束版 | 首版过期，不能先交接它 |
| 09:56:00、10:55:59 | 无 | 已有更正，首次同步时没有收到结束版的证据 |
| 10:56:00 | 无 | 更正也已到期 |

再选「更正」。这次两路都已尝试交接结束版。手机 09:55:10 送达，09:55:12 获知。邮件 09:55:40 送达，09:56:01 才获知。09:56:00 处理更正时只能给手机。再前进一秒，可以修正邮件历史，不能倒过来改写上一秒的决定。

B 队提醒等待实验仍按[已确认的到达时刻](cohort.md)和另加的本人等待分别计算。这里只检验发出前的限制，不把交接次数或早到的服务受理回执算作设备到达。

## 预先登记的核对结果

- 两天 × 各路三种许可 × 两种窗口状态 × 四种网络状态，共 144 条路径、288 次渠道判断。72 次允许交接，立即再检查没有新增。样例组合的频数不能推算真实送达率。
- 12 次首次重连和两组更正时间线均按上表核对。三段报告期 × 三种报告 × 三种许可 × 两种窗口状态共 54 项，[日报与周报](digests.md)可交接 24 项。邮件详情须在开窗状态下复验，许可最长 24 小时，截止秒起失效。
- 两渠道各在同步、交接、受理和送达确认的 SQLite 事务内和提交后强制退出，合计 16 次。6 次尚无交接，显式恢复前提后可首次尝试。10 次已留下未知、受理或送达记录，都不重发。另测进程争用、撤权、恢复备份。只允许新进程接管。接管不继承旧许可，恢复副本还要移除订阅。
- [桌面样例](https://github.com/agtaguero/Stock/commit/1693d674569bf70b7e82f4d71a6e67f5cc6ee3ab)与[本机工作进程](../../../services/following/p2_background.py)分开复核。网页五档宽度分别检查浅色和深色，共 10 种布局，外部请求为零。物理手机锁屏、操作系统休眠、邮箱投递和真实通知权限仍待另行验收。

## 本机复算

在仓库根目录使用已准备好的开发环境。下面的命令不会创建订阅，也不调用外部服务。

```bash
.venv/bin/python -m tests.performance.p2_background
.venv/bin/python -m pytest -q tests/following/test_p2_background.py
pnpm exec vitest run tests/contracts/background.test.ts
node infrastructure/development/background-page.mjs --check
CHROMIUM_BIN="$(command -v google-chrome)" node tests/platform/p2-background.mjs
```

[独立复核逻辑](../../../apps/desktop/renderer/pilot/backgroundLedger.ts)与[进程退出测试](../../../tests/following/test_p2_background.py)可分别查看。首版[单文件](https://github.com/agtaguero/Stock/blob/b29dc4c3232e889aecfe142f473fbff7f2cda70e/docs/evidence/p2/background.html) SHA-256 为 `f0e2af968897d934d51e41a47ee6b4238931991765069389bdf5531f6ea8f240`。后续单文件增加「委托全程」与「收件顺序」，[新版本与摘要](inbox-order.md)另列。
