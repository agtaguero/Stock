# 观潮 Ubuntu 发布

Ubuntu 22.04 LTS 与 Ubuntu 24.04 LTS 的 amd64 桌面是后续版本的共同兼容目标。两套系统安装**同一个文件**。单独部署的后台也须在两套系统复验。预览版和正式版都走这条检查路径。

## 下载与核对

在 [GitHub Releases](https://github.com/agtaguero/Stock/releases) 选择目标版本。桌面用户只需 `.deb`。运行 `dpkg --print-architecture` 应显示 `amd64`。使用对应发布页的安装命令可先校验 SHA-256，升级前请退出旧程序并备份。

完整 ZIP 是通过双系统验证的原始构建包，内部清单列出桌面包、后台包、文档和样例。发布页的 `SHA256SUMS` 只列出三个对外下载的文件。不要混用同版本其他构建的清单。历史版本及标签保留。

## 构建候选版本

1. 从已包含双系统检查的 P1.7.1 或后续集成提交开始。原 P0 源码保留作历史参考。修改版本号和更新日志，维护开发文档、路线图及安装说明。
2. 运行 `.github/workflows/application.yml`。在 24.04 构建一次并检查系统库需求、安装、沙箱、交互与独立后台。22.04 下载相同的构建，核对摘要和提交，再用普通用户验证默认启动、X11、Wayland、Mutter 和 IBus。不要将仅解包的外部请求测试用作发布依据。
3. 对通过测试的**同一提交**创建带注释的版本标签。记录应用构建的运行编号，使用对应版本的 `docs/releases/<标签>.md` 编写说明。首行为标题，其余为变更、安装要求和已知限制。发布工具和说明保存在默认分支。
4. 打开[双版本发布](https://github.com/agtaguero/Stock/actions/workflows/publish-ubuntu.yml)，在 `main` 手动指定标签和运行编号。默认仅核验。确认内容后，勾选发布再运行。含预发布后缀的版本标记为 Pre-release。推送分支或标签不会自动公开附件。

命令行可先用以下方式核验。发布时将最后一个参数改为 `publish=true`。

```bash
gh workflow run publish-ubuntu.yml --repo agtaguero/Stock --ref main \
  -f tag=v1.0.0-alpha.1.p1.7.1 -f run_id=52898169218 -f publish=false
```

## 发布失败时

- 构建提交、标签、仓库、工作流、运行器、步骤或文件校验不匹配时停止。测试失败、被跳过或构建包过期时先重新验证对应提交。
- [发布程序](../infrastructure/releases/ubuntu.py)从可信的默认分支执行，按清单读取候选 ZIP，不运行包里的代码。先创建草稿，比对 GitHub 返回的每个文件名、大小与 SHA-256，再公开。公开后还会匿名下载每个附件复核。
- 若已有同名发布或草稿，先核对状态。工具不替换附件，不删除旧版本。若公开后的下载复核失败，先核对已发布的附件和网络状态，避免重复创建发布。
- 如果 [GitHub 停用 22.04 运行器](https://github.com/actions/runner-images/issues/14254)，应先迁移到能验证 22.04 和 Chromium 沙箱的受控环境，并同步更新检查及测试。缺少 22.04 的合格结果时保持发布阻断。不得仅修改运行器标签，也不要关闭应用沙箱。

在仓库根目录运行 `python3 -m unittest discover -s infrastructure/releases` 即可离线验证发布规则。
