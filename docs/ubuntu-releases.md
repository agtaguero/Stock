# 观潮 Ubuntu 发布

Ubuntu 22.04 LTS 与 Ubuntu 24.04 LTS 的 amd64 桌面是后续版本的共同兼容目标。两套系统安装**同一个文件**。单独部署的后台也须在两套系统复验。预览版和正式版都走这条检查路径。

## 下载与核对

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

## 如何保留 Ubuntu 22.04 检查

P1.7.1 的[原始构建](https://github.com/agtaguero/Stock/actions/runs/52898169218)分别使用 GitHub 的 24.04 和 22.04 运行器。[GitHub 计划于 2027 年 4 月 17 日停用 22.04 运行器](https://github.com/actions/runner-images/issues/14254)。后续应用构建默认使用以下方式，用户的电脑无需安装虚拟机。

- 24.04 构建并实装桌面与后台。第二台 24.04 运行器通过 KVM 和 LXD 启动独立的 Ubuntu 22.04 虚拟机。虚拟机核对系统、amd64 架构和 glibc 2.35，接收同一份构建文件，保留 Chromium 沙箱，以普通账号运行完整的 22.04 测试。
- 测试通过后，虚拟机写出 `jammy.txt`，记录实际系统、构建提交、桌面和后台的 SHA-256。对应构建产物为 `guanchao-jammy-<提交号>`。发布程序同时检查两个任务、启动与清理步骤、记录所属运行和文件摘要。两次普通的 24.04 测试无法满足发布条件。
- GitHub 仍提供 22.04 运行器期间，可以在应用构建中手动指定 `hosted_jammy=true` 做对照。该路径直接核对运行器标签和安装、桌面、输入法等步骤。两个路径都要求同一提交在 24.04 与 22.04 通过。

## 发布失败时

- 构建提交、标签、仓库、工作流、运行器、步骤或文件校验不匹配时停止。测试失败、被跳过或构建包过期时先重新验证对应提交。
- [发布程序](../infrastructure/releases/ubuntu.py)从可信的默认分支执行，按清单读取候选 ZIP，不运行包里的代码。先创建草稿，比对 GitHub 返回的每个文件名、大小与 SHA-256，再公开。公开后还会匿名下载每个附件复核。
- 若已有同名发布或草稿，先核对状态。工具不替换附件，不删除旧版本。若公开后的下载复核失败，先核对已发布的附件和网络状态，避免重复创建发布。
- 若虚拟机无法启动、运行环境不符或实测记录不完整，先排查 KVM、Ubuntu 镜像和软件源，再重新测试。缺少任一系统的合格结果时停止发布。保留沙箱与两套系统的检查。

使用 Python 3.11 或更新版本，在仓库根目录运行 `python3 -m unittest discover -s infrastructure/releases` 即可离线验证发布规则。桌面用户无需安装 Python。

## 手动核对免注册名录

[行情格式检查](../.github/workflows/quote-contract.yml)的 `directory` 选项一次只取沪市或深市的一张股票名单。无需登录行情服务，不能同时选复权、历史日线或市场分布。只核对市场回显、地区、类型、标识、数量和名称格式，最多接收 2 MiB。作业仅记录汇总，不在日志或产物中保留名称、代码或原始响应。上市日期统计只核对字段形状，不能据此判断交易状态。

该检查供后续开发版按简称查找代码使用。已发布的 P1.9.1 仍通过六位代码查询。安装版中的选择、清除和独立查价另在双系统测试。行情手查不取得云端处理、自动交易或批量分发权限。
