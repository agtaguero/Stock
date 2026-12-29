# 观潮 · 更新日志

产品版本与设计迭代分别记载。正式发布后在此保留对应版本的变更及发布链接。

## 1.0.0 · 未发布

### 2026-12-29

- 确认 [Linux 为首测桌面平台](docs/ROADMAP.md#platforms)，后续适配 Windows 和 macOS。分开记录 Linux 安装版与独立 Linux 后台的测试结果。本次仅更新计划。
- 确认 [P0 实施方案](docs/p0-1.0.0.md)，把 4 个工作包细化为 5 步、20 个子项。为首周四股走查、独立交接和第三周 Alpha.1 目标设置检查条件。
- 明确[技术选型与目录归属](docs/p0-architecture-1.0.0.md)。桌面采用 Electron、React、TypeScript 和自研 Canvas 图表，Python 后台支持本机及独立 Linux。P0 采用 SQLite WAL、Parquet、DuckDB 和 Polars，P1 再评估服务器 PostgreSQL。
- 增加 [P0 验收手册](docs/p0-acceptance-1.0.0.md)，沿用原 19 项场景，补充 10 项性能目标、实际测量办法和发布判定。实时行情单独核权比测。本次只更新规划文档。

### 2026-12-28

- 确认 [P0～P5 开发计划](docs/development-1.0.0.md)，明确四次体验交付、两次内部演示和正式版范围。看盘优先，量化基础并行，P2 提前统一回测与模拟交易规则。
- 将主智能体、Desktop、Data、Research 的职责拆入[六期共 24 个工作包](docs/development-agents-1.0.0.md)，为[96 项现有验收场景](docs/acceptance-map-1.0.0.md)分配主责、复核和跨期复验。当前仅完成规划。
- 确认 [桌面前端 4.1.1 ＋ 三条定稿修订](docs/frontend-1.0.0.md)。统一看盘、团队、实验、账户及后台入口。明确样本身份与计数、任务时间与操作回执、焦点与实际点击区域。
- [归档设计稿和评审](docs/design/1.0.0/README.md)，补齐视觉规范、四条操作路径和 [32 个待验收场景](docs/design/1.0.0/acceptance.md)。保留原型原件，未改动应用代码。
- 增加[九页定稿导读](docs/design/1.0.0/guide.pdf)，从六个关键画面查到月报分支和三条修订。
- 增加 GitHub Actions 文档完整性检查与 ZIP 打包，不执行原型脚本。
- 在 Stock 独立建档，汇集先前确认的产品、行情与 AI 研究方案。保留旧版资料的固定版本链接。订阅月费按变量记录。
- 补充 GPT 岗位分工、非 GPT 独立对照、模型授权与成本核算方案。

### 2026-12-27

- 确认长期自主研究、团队竞争、独立模拟账户、总监调配和阶段验收方向。
- 确认 Electron 桌面与可独立运行的 Linux 后台分工，整理行情降级、历史时点、数据预算和比测方案。
