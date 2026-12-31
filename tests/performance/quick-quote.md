# 等待本机资料时能否先使用行情输入框

在 GitHub Ubuntu 24.04 使用同一安装包和正常沙箱，不改变后台、资料或响应速度。A 按原路径，等空自选出现再点「查看真实行情」。B 在主窗身份确认后，一看到相同的按钮就点。两组都用新的空资料库初始化一次，接着交替 24 对，每四对依次为 AB、BA、BA、AB。两次初始化单独保留。

[采样程序](quick-quote.mjs)使用 Playwright 进程的同一单调时钟，从请求启动桌面算起，以微秒记录首窗文档就绪、点击返回、填入固定代码且查询按钮可用，以及空自选出现的时刻。最后一项按页面动画帧观察，不代表后台完成全部计算的时间或实机刷新。主指标为每对 B 减 A 的输入就绪时间，另报空自选时差和 B 组在空自选之前能够输入的对数。按每台运行器分开报告中位数、最近秩 P95 和最大值，不汇总不同机器的绝对时间。

不按回车、不点击查询，不使用账号或个人配置。用测试代码拦截专用行情会话，若输入过程触发外发、输入被刷新覆盖、焦点丢失或出现价格则失败。另在功能测试里延后本机偏好返回，用合成价格检查手动查询、页面过渡、关窗和二次打开。

选择 [Ubuntu 应用检查](../../.github/workflows/application.yml)的 `quick_quote` 手动运行。执行普通构建或发布时默认不计时。每份记录只有首尾、运行顺序、版本和计时。与公网行情等待、五日盘中核对和后台启动实验分别报告。

```bash
.venv/bin/python -m tests.performance.quick_quote quick.jsonl
.venv/bin/python -m pytest -q tests/performance/test_quick_quote.py
pnpm test:e2e tests/e2e/quotes.spec.ts --grep '先查行情|replay remain|main window boundary'
```
