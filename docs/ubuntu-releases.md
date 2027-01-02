# 观潮 Ubuntu 发布

Ubuntu 22.04 LTS 与 Ubuntu 24.04 LTS 的 amd64 桌面是后续版本的共同兼容目标。两套系统安装**同一个文件**。单独部署的后台也须在两套系统复验。预览版和正式版都走这条检查路径。

## 下载与核对

[当前 P1.9.11 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.11) · [双系统安装、真实行情与公开下载实测](releases/v1.0.0-alpha.1.p1.9.11-checks.md)

[历史 P1.9.10 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.10) · [双系统安装、真实行情与公开下载实测](releases/v1.0.0-alpha.1.p1.9.10-checks.md)

[历史 P1.9.9 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.9) · [双系统安装、真实行情与公开下载实测](releases/v1.0.0-alpha.1.p1.9.9-checks.md)

[历史 P1.9.8 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.8) · [双系统安装、真实行情与公开下载实测](releases/v1.0.0-alpha.1.p1.9.8-checks.md)

[历史 P1.9.7 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.7) · [双系统安装、真实行情与公开下载实测](releases/v1.0.0-alpha.1.p1.9.7-checks.md)

[历史 P1.9.6 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.6) · [双系统安装、真实行情与公开下载实测](releases/v1.0.0-alpha.1.p1.9.6-checks.md)

[历史 P1.9.5 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.5) · [双系统安装、真实行情与公开下载实测](releases/v1.0.0-alpha.1.p1.9.5-checks.md)

[历史 P1.9.4 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.4) · [双系统安装、真实行情与公开下载实测](releases/v1.0.0-alpha.1.p1.9.4-checks.md)

[历史 P1.9.3 预览版](https://github.com/agtaguero/Stock/releases/tag/v1.0.0-alpha.1.p1.9.3) · [双系统安装、真实行情与公开下载实测](releases/v1.0.0-alpha.1.p1.9.3-checks.md)

在 [GitHub Releases](https://github.com/agtaguero/Stock/releases) 选择目标版本。桌面用户只需 `.deb`。运行 `dpkg --print-architecture` 应显示 `amd64`。使用对应发布页的安装命令可先校验 SHA-256，升级前请退出旧程序并备份。

完整 ZIP 是通过双系统验证的原始构建包，内部清单列出桌面包、后台包、文档和样例。发布页的 `SHA256SUMS` 只列出三个对外下载的文件。不要混用同版本其他构建的清单。历史版本及标签保留。

## 构建候选版本

[P1.8 同包双系统构建](https://github.com/agtaguero/Stock/actions/runs/52927131583)额外使用 `sample_quote=true` 验证已安装应用的手动查询。只有在 P1 源码分支手动选择这一项才向第三方请求两笔公开示例。日常构建、打标签和发布校验不触发查询。详见[具体复测方式](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.8/docs/market-quotes-p18.md)。

1. 后续版本从 [P1 集成分支](https://github.com/agtaguero/Stock/tree/feature/p1-integration) 或含同等检查的提交开始。原 P0 源码保留作历史参考。修改版本号和更新日志，维护开发文档、路线图及安装说明。
2. 运行 `.github/workflows/application.yml`。在 24.04 构建一次并检查系统库需求、安装、沙箱、交互与独立后台。22.04 下载相同的构建，核对摘要和提交，再用普通用户验证默认启动、X11、Wayland、Mutter 和 IBus。不要将仅解包的外部请求测试用作发布依据。
3. 打标签之前，可从 `main` 运行[只读候选检查](https://github.com/agtaguero/Stock/actions/workflows/check-ubuntu-build.yml)，填写带 v 前缀的版本号、完整提交号与运行编号。它复用发布校验，无法写仓库、创建标签或公开文件。
4. 对通过测试的**同一提交**创建带注释的版本标签。记录应用构建的运行编号，使用对应版本的 `docs/releases/<标签>.md` 编写说明。首行为标题，其余为变更、安装要求和已知限制。发布工具和说明保存在默认分支。
5. 打开[双版本发布](https://github.com/agtaguero/Stock/actions/workflows/publish-ubuntu.yml)，在 `main` 手动指定标签和运行编号。默认仅核验。确认内容后，勾选发布再运行。含预发布后缀的版本标记为 Pre-release。推送分支或标签不会自动公开附件。

命令行可先用以下方式核验。发布时将最后一个参数改为 `publish=true`。

```bash
gh workflow run publish-ubuntu.yml --repo agtaguero/Stock --ref main \
  -f tag=v1.0.0-alpha.1.p1.7.1 -f run_id=52898169218 -f publish=false
```

## 从公开预览版升级与回退

P1.9.11 从候选分支手动运行应用构建，勾选 `installed_upgrade`、`sample_quote`、`sample_directory`、`sample_index`、`sample_breadth`、`sample_basis`、`sample_close`、`sample_home`、`sample_group`、`sample_history`、`sample_first`、`sample_reference`、`sample_minutes`、`sample_snapshot`、`sample_table`、`sample_shift` 和 `sample_factors`。`sample_basis` 同时检查千日行情，无需重复勾选 `sample_long`。在两套干净的 GitHub 托管测试环境分别进行下列操作。脚本只接受专用环境和临时资料，不在用户机器上执行。历史版本保留原检查口径。

1. 核对公开 P1.9.10 桌面包预先固定的 SHA-256（`fe9794e5ff0f09628670be09900a285f23b68f9a3970d6aaf040125ec92f4b81`），安装后用普通用户创建虚构历史版本、B 队投研记录和两路订阅，备份原库。
2. 从同一次 Actions 构建中取 P1.9.11，核对清单及两个包的名称和版本，用 `dpkg --compare-versions` 确认 .9.11 高于 .9.10 后再升级。检查旧记录、修订、订阅、追加历史及恢复副本的停发状态。
3. 仅在测试环境重装原版，使用升级前的备份恢复到新的目录核对。之后再次安装候选包，运行常规安装和桌面检查。

4. 普通用户在安装版手动查看千日行情。24.04 查沪市样例，22.04 查深市样例，分别复核两种口径的回执和日周月图。只记录计数和校验结果。
5. 安装版分别手查上证指数或创业板指历史、收盘指标及带日期的涨跌家数。有共同日期时，独立核算最高、最低、收盘点位之差。缺少共同日期则记录缺口，不能认定已完成同日比对。
6. 在收藏首页查询本页，检查两个固定代码的身份、数据条数和图表，清空后复核报价已经撤回。另外在多股查询单独复核合查和逐日对照。
7. 两家历史日线有共同日期时，分别核对每一天的原始量额、缺项和差额。24.04 查沪市，22.04 查深市。数值不一致须如实展示。不得用一方的结果填补另一方。
8. 无收藏时，从个人首页输入一个代码，沪市按回车、深市点击「首页查价」。核实返回价、行情日和图表，打开详查只带入代码，退出后清空。
9. 在千日行情中按三组相邻开市日对照另一家的前复权。各自逐项核对四价和差额。两组请求后至少间隔 62 秒才发第三组。其他匿名 A股数据 API 请求也要遵守同一限频。
10. 在原价日线单独查昨收和累计因子，同日四价与相邻开市日分开记录。
11. 在日期列表出现后核对所选日期，查询单股盘后分时。分开记录返回数、标签缺口与六项日线对照。
12. 独立查询个股快照，再查主日线。核对日期、代码、三个比较结果和来源说明。历史标记不决定今日交易状态。24.04 从首页查一只，22.04 从收藏选一只。
13. 先查单股原价再按日期查沪深收盘表。两套系统分别查 2026-12-31 和 12-30。核验两市范围、排除数、筛选、同日四价和量额。清除后主日线保留。昨收核对另列量额精度试算。
14. 分别按 `sample_shift` 和 `sample_factors` 手动查两张收盘表，后者另查两日累计因子。分别核对沪市、深市和两市总数、单边缺项、昨收与前收差异、改判及换算分类。两套系统固定为 12 月 30 日至 31 日及 29 日至 30 日。盘后分时另按 7 个起点核对 28 个目标在当日的位置。
15. 24.04 安装后按刚构建的桌面输出逐文件核对应用归档。在两套系统用同一个桌面包验证 130% 字号下缩到 426 像素后立即切页，分别在两档字号上来回跨越侧栏出现的四个临界宽度。

16. 在首页查询返回的原价记录中独立复算多股区间结果，核对日期、缺报和涨跌幅，不为对照另发请求。安装包内的投研演练只用合成数据，手机和邮件均不真实外发。

只读候选检查和发布复用同一套校验。P1.9.11 要求构建、两套系统实装及两套联网查询分别通过。每套系统的 16 个行情选项应留下 15 步成功记录。示例与历史量额共用一次安装会话，只勾选历史量额无法通过。两套系统都要完成名录搜索、指数对照、市场分布以及 P1.9.10 升级与回退、千日行情、收盘概览、收藏首页、沪深合查、历史量额、空白首页查价、两家前复权、昨收与因子、盘后分时、独立快照、沪深收盘表和两个相邻日检查。另要求 24.04 的安装归档核对成功。宿主机记录不能替代虚拟机。完整 ZIP 内清单覆盖 75 个文件，另附清单。18 个演练和性能页面、导航、26 份编号样例和 6 份模板按文件名与内容核对。以往版本按各自发布时的口径复核。

单次匿名验证选项 `sample_quote`、`sample_history`、`sample_breadth`、`sample_directory`、`sample_group`、`sample_home`、`sample_first`、`sample_basis` 和 `sample_index` 分别覆盖同源前复权、另一服务的历史日线、无代码的市场分布、按交易所载入名录、两只固定样例的合并查询、首页自选、空白首页查价、前复权对照和指数对照。需手动启用，普通离线构建不查询行情。请勿在公开日志或截图中记录真实报价。另有 `sample_reference`、`sample_minutes`、`sample_snapshot`、`sample_table`、`sample_shift` 和 `sample_factors`。先核对匿名使用条件，不在日常测试中调用。

单独复查市场汇总时，在 `quote-contract.yml` 选 `TRADE` 或 `UPDOWN`。历史量额选 `SH_ACTIVITY` 或 `SZ_ACTIVITY`。复核三组相邻日的前复权选 `SH_BASIS` 或 `SZ_BASIS`。对照昨收、分钟和快照分别用 `SH_REFERENCE`、`SH_MINUTES`、`SH_SNAPSHOT` 或对应的深市选项。按日收盘表选 `TABLE_1231` 或 `TABLE_1230`。外部日历按三周区间选 `CALENDAR` 或 `CAL_CONTROL`，按元旦起十天选 `CAL_JANUARY` 或 `CAL_BASELINE`。日历不完整时保留失败记录，不从缺项判断休市。每次只查一个固定样本或指定的日期组合。主分支的工作流从[已审查的应用提交](https://github.com/agtaguero/Stock/commit/a98783ae90953e9da2e2476510b7556bc7ed0c45)读解析器与脚本，不引用移动中的分支。应用分支运行时使用本次提交。

## 如何保留 Ubuntu 22.04 检查

P1.7.1 的[原始构建](https://github.com/agtaguero/Stock/actions/runs/52898169218)分别使用 GitHub 的 24.04 和 22.04 运行器。[GitHub 计划于 2027 年 4 月 17 日停用 22.04 运行器](https://github.com/actions/runner-images/issues/14254)。后续应用构建默认使用以下方式，用户的电脑无需安装虚拟机。

- 24.04 构建一次，再由两项独立作业[并行实装](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/ci-diagnostics.md#双系统并行验收)。一台 24.04 运行器安装桌面与后台，另一台通过 KVM 和 LXD 启动独立的 Ubuntu 22.04 虚拟机。虚拟机核对系统、amd64 架构和 glibc 2.35，接收同一份构建文件，保留 Chromium 沙箱，以普通账号运行完整的 22.04 测试。
- 测试通过后，虚拟机写出 `jammy.txt`，记录实际系统、构建提交、桌面和后台的 SHA-256。对应构建产物为 `guanchao-jammy-<提交号>`。发布程序同时检查两个任务、启动与清理步骤、记录所属运行和文件摘要。两次普通的 24.04 测试无法满足发布条件。
- GitHub 仍提供 22.04 运行器期间，可以在应用构建中手动指定 `hosted_jammy=true` 做对照。该路径直接核对运行器标签和安装、桌面、输入法等步骤。两个路径都要求同一提交在 24.04 与 22.04 通过。

使用并行构建作为候选前，先确认 `main` 上的[只读核验程序](../infrastructure/releases/ubuntu.py)已包含并行作业校验。旧核验程序会拒绝包含多个 24.04 运行器的新构建。历史两作业记录仍按原规则检查。

开发分支的[按改动回归](https://github.com/agtaguero/Stock/blob/v1.0.0-alpha.1.p1.9.11/docs/ci-diagnostics.md#按改动选择桌面用例)通过后不能直接发布。24.04 安装作业中的「验证桌面、回看、数据中心与独立服务」必须成功。若只通过了「验证桌面、按改动范围运行 X11 回归」，请在同一提交手动运行完整工作流并按版本选择必需的升级和行情项目。

并行构建按作业名称、实际运行器、提交与运行编号核对。上传试用包只计入构建作业，升级回退只计入各自系统的安装作业。版本要求的联网项目须在对应系统的手动行情作业中完成。两套系统的联网作业要么都跳过，要么都在同次手动运行中通过。需要联网验收的版本不接受跳过。候选包在安装前就会上传，须等完整工作流通过且发布核验成功，才能进入发布步骤。

## 发布失败时

- 构建提交、标签、仓库、工作流、运行器、步骤或文件校验不匹配时停止。测试失败、被跳过或构建包过期时先重新验证对应提交。
- [发布程序](../infrastructure/releases/ubuntu.py)从可信的默认分支执行，按清单读取候选 ZIP，不运行包里的代码。先创建草稿，比对 GitHub 返回的每个文件名、大小与 SHA-256，再公开。公开后还会匿名下载每个附件复核。
- 若已有同名发布或草稿，先核对状态。工具不替换附件，不删除旧版本。若公开后的下载复核失败，先核对已发布的附件和网络状态，避免重复创建发布。
- 若虚拟机无法启动、运行环境不符或实测记录不完整，先排查 KVM、Ubuntu 镜像和软件源，再重新测试。缺少任一系统的合格结果时停止发布。保留沙箱与两套系统的检查。

使用 Python 3.11 或更新版本，在仓库根目录运行 `python3 -m unittest discover -s infrastructure/releases` 即可离线验证发布规则。桌面用户无需安装 Python。

## 手动核对免注册行情和名录

[行情格式检查](../.github/workflows/quote-contract.yml)的 `directory` 选项一次只取沪市或深市的一张股票名单。无需登录行情服务，不能同时选复权、历史日线或市场分布。只核对市场回显、地区、类型、标识、数量和名称格式，最多接收 2 MiB。作业仅记录汇总，不在日志或产物中保留名称、代码或原始响应。上市日期统计只核对字段形状，不能据此判断交易状态。

这项检查供 P1.9.2 按简称查找代码使用。P1.9.1 仍通过六位代码查询。安装版中的选择、清除和独立查价另在双系统测试。行情手查不取得云端处理、自动交易或批量分发权限。

`GROUP` 手动合查两只固定沪深示例，分别核对回显、交易日顺序与价格字段。另选 `SH_INDEX`、`SZ_INDEX` 或 `SH_LONG` 时分别核对一条历史序列。这些检查不同时开启名录、复权等选项。只记格式与条数，不记录原价，不定时采集。

`SH_RAW` 与 `SZ_RAW` 按次查一地的千日原价，`SH_FORWARD` 与 `SZ_FORWARD` 单独查比例前复权。后者是计算价，只统计字段、精度和时序。`SH_QF` 与 `SZ_QF` 另查 A股数据 API 前复权请求上限与实际条数。这些单独的格式检查不能替代安装版实测。

[P1.9.2 试用范围](releases/v1.0.0-alpha.1.p1.9.2.md) · [双系统安装、手动查询和匿名下载核验](releases/v1.0.0-alpha.1.p1.9.2-checks.md)
