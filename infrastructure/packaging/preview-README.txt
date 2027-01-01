观潮 Stock   |   P1.9.3 千日行情、五分钟线与季度复盘
Ubuntu 22.04 / 24.04 LTS amd64   ·   1.0.0-alpha.1.p1.9.3
试用包对应 agtaguero/Stock 的提交 @COMMIT@。
两版 Ubuntu 共用一个桌面包。运行 dpkg --print-architecture 应得到 amd64。
22.04 请使用本包中的 p1.9.3 版。旧版 p1.7 要求 libc6 2.39，不能在 22.04 上安装。
以下手册和视频展示 P1.7 界面，安装命令请用本说明中的新文件名。
从 Stock-P1.7-guide.pdf 第 2 页选择起点。也可以先看 Stock-P1.7-walkthrough.mp4。
配套的简体中文字幕与影片同名，时长约 87 秒，含 14 章。
手册和计时记录说明已测版本。其他提交的构建结果请以对应测试为准。

不安装，也可以直接用浏览器打开这八个离线页面
  · Stock-P1.9-five-minute.html　浏览本机五分钟原价。examples/five-minute-template.csv
    只有表头，先按列填入有权使用的资料。日线前收表头另供桌面「本机对照」使用。
  · Stock-P2-cohort.html　核对 20 份虚构计划，选择原队与收到提醒后等待 1、5、15、30 分钟。
    在「使用本机文件」中可以一次选择 examples 内的 12、13 两个配套样例。
  · Stock-P2-quarter.html　复盘四队、对照、季度开销与买入前仓位。本人栏默认留空。
    examples/quarter-accounts-template.csv、quarter-costs-template.csv 两份模板需填全。
  · Stock-P2-book.html　核对盘口和两路提醒延迟。可选 examples/11-fictional-book.csv，
    也可选择自己的合规单日文件。个人资料只在本地处理，关闭页面后清除。
  · Stock-P2-transport.html　查看受理、未知和送达的区别。演练邮件可存为 EML，不发送。
  · Stock-P2-notices.html　试「只订阅邮件」，核对为什么一分钟后的候选卖一会改变。
  · Stock-P2-execution.html　选择 10、20、30 万元，核对可卖、部分成交和撤销。
  · Stock-P2-lab.html　复查共同样本、配对成绩、重复提交与中断恢复。

P1.9.3 在主窗口离线试用
  · 「模拟月报」→「季度复盘」核对错过卖出后，下一笔买入可能使仓位越过上限。
  · 「云端通道」→「额度预留」或「流式回执」复核中途断开和分段工具调用。
  · 「通知演练」→「日报与周报」按实际获证时间判断是否赶上这一期。
  · 「查看真实行情」→「核对行情文件」→「盘中时效」可读 examples/14-fictional-freshness.csv。
  · 「体验演示」→「团队」→「从哪里来」，看 31 条线索和 12 项工作。选择「四队独立意见」
    比较 16:05 和 16:20 两个时点能看到哪些判断。已提交但尚未披露的观点保持隐藏。
  · 「投研演练」→「B 队实验」→「自研工具」查看初版的两项失败，切到「用途与停用」
    试着先排队再停用。「云端通道」→「岗位预检」按合成回执检查 11 个岗位。
  · 「投研演练」→「B 队实验」。查看六个虚构样本的成本、基准和失败原因。团队隔离、
    云端模型和通知使用固定样例。不会调用生产模型，没有本地回退或交易接口。
  · 「通知演练」可分别订阅 B 队手机和邮件，复算提醒时点。队列受理不等于已送达，
    过期行不补报价。不会向真实手机、邮箱发信，不需要输入任何地址、账号或密钥。
    在「试验保留范围」看取消团队、断网恢复与单独保留。另可通过「分步演练」查看消息。
  · 「云端通道」核对回执、用量、费用与资料许可。模型使用合成回执，实际请求为零。
  · 「模拟月报」查五个模拟账户、经理交接和项目开销。本人一栏默认空白。
  · 「查看真实行情」→「核对行情文件」，选择 examples/10-fictional-quote.csv，
    比较两条虚构记录的时刻、昨收和状态缺项。此步骤不需要联网。
  · 本机日线入库后可按资料版本或当时可见时刻回看。无版本时不填补历史。

在主窗口查询沪深 A 股真实行情
  · 按 Ctrl+Shift+K 或点「查看真实行情」。进入「千日行情」，原价和比例前复权分别手动查。
    每次向 free-api.tickflow.org 发一个代码和所选口径，最多 1,000 条。两种口径均来自同一服务。
    日期缺失会断开，按较早请求日排除当天。日、周、月 K 在本机合成。复权价不用于模拟成交。
  · 个股日线里的「本机对照」可以读 examples/daily-proof-template.csv 同列的本机日线文件。
  · 「按名称找代码」按市场向 free-api.tickflow.org 取当前股票列表，搜索词留在本机。
    「多股查询」粘贴 2 至 5 个代码，点查询后将列出的代码一并发往 api.ashareapi.com。
  · 「指数对照」分别手动查个股和指数，每次向 free-api.tickflow.org 发一个对应代码。
    最多取 250 条历史日线，按较早请求日前的共同日期比较。盘中不实时更新。
  · 首页选「查看真实行情」，输入沪深 A 股 6 位代码，点「查询行情」。已有演示自选可用
    Ctrl+K 输入代码，选「查看真实行情」再查询。回看时请先退出回看。
  · 免费且无需登录。手动查个股、刷新或另查前复权时才把当前代码发往 api.ashareapi.com。
    「查询市场涨跌」单独取六项家数，不发代码。只标接收时刻，行情日和时刻待核。
    数据源可看到访问 IP。按服务条款仅限个人非商业研究，不得转售、分发或对外展示行情。
    https://ashareapi.com/terms/
  · 免费档约五分钟更新，延迟不固定。核对行情日、接收时间与缓存提示。
    并非逐秒推送，没有盘中成交时刻或五档。刷新失败时旧值仍标原日期。
  · 选择「日线互核」并另点「查询TickFlow日线」，会把这一只股票的代码发往
    free-api.tickflow.org。只核对首查日之前的历史日线。对方也会看到网络地址。
    不能据此认定两家上游独立、盘中可成交或交易所昨收已核实。
  · 「本机对照」可用已保存的个人日线或自行选择的因子文件。查过两只后选「同日对比」，
    用左右键逐日看共同日期与缺口。以上两项不再发请求。
  · 点星标可在这台电脑收藏代码。关闭查询面板后清除报价。不会写入本地日线、
    演示、提醒、研究、模型或模拟账户。点击「体验演示」仍是 13 只虚构证券。

不安装也能核对一份分钟线
  · 打开 Stock-P1.7-minutes.html，试「缺一分钟」「竞价有量」「金额异常」。
    选「完整一天」对比是否计入 09:30。虚构日线文件的下载入口在页面底部。
    用本地文件时，先选一只股票一个交易日的分钟 CSV，再选同一天的日线 CSV。
    只读本地文件，不能把分钟数据写入资料库，也不会请求在线行情。

P1.7 的本机测试记录
  · 打开 Stock-P1.7-memory.html，切换到两份安装包，比较连续读表和停读一分钟的变化。
  · 打开 Stock-P1.7-models.html，选同一权重和服务，再点不同标题和行号位置。
    对照原稿、更正稿是否都通过。页面内可下载筛选结果。完整表见同名 CSV。
    这些记录来自虚构题目，打开页面不会加载模型或联系服务。

P1.7 的界面复核
  · 打开 Stock-P1.7-review.html，按 J、K 翻页，或直接选第 11 组。
    选「并排」再切换「筛选前」和「筛选后」，核对两份海川精工记录的日期。
    14 组均为离线截图，已注明原型和安装版中缺少的操作，数据为虚构演示。

P1.7 的日线预览
  · 用独立的试用目录打开 examples/08-fictional-reference.csv，三条均为虚构。
    展开「对照文件值和重算值」，找出第 2 条的两处差异，再看第 3 条缺前收的处理。
    核完关闭预览。即便保存了日线，单独的涨跌对照明细也不入库。
  · 在「整表核对」里，A 选 08，B 选 09-fictional-crosscheck.csv。
    两条的七项数值一致，另一条缺前收。展开文件 A 的检查提示，涨跌列仍有问题。
    具体步骤见 examples/README.md。附带的 1.5 与 1.6 手册标注各自录制版本。

P1.6 的公告与模型核验
  · 在本地浏览器打开 Stock-P1.6-excerpt.html，无需安装即可试粘贴利润表。
    点「填入虚构示例」，手选第 2 列，复核后勾选确认，加入清单并导出 CSV。
    录入自己的材料前点「全部清空」。重复粘贴时核对列名、负号和缺项。
    页面只处理选中的行，不读取 PDF 或网页。导出的 CSV 将保存在下载目录。
  · 按 Ctrl K 搜「归母净利润」，选 06 文件，找到 CSV 第 2 行，点「逐项对照」。
    另选 07 为 B，选择 B 第 2 行。A 选元，B 已标万元，每股收益勾选元/股。
    应看到归母净利润相差 −178,000 元。文件只在本机读取，不会发给模型。
  · 本机模型核验增加「全称辨认」。只用虚构题目，不会自动启动。
  · 副窗移动到不同缩放比例的屏幕时，盘口保留同一只股票的阅读位置。

从这里开始
  · 打开 Stock-P1.6-models-full.html，点「三种名称」对照两种提示。
    旧版模型报告的内容也在这一页，无需下载权重或启动服务。
  · 打开 Stock-P1.6-coverage.html，切换上午与下午，查看两边同时缺失的点。
    这份练习只包含虚构的五天，不能用于判断实际服务质量。
  · 打开 Stock-P1.6-guide.pdf，按图试用虚构文件，再看公开公告的舍入实例。
  · 播放 Stock-P1.6-walkthrough.mp4，13 个章节，另附简体中文字幕。
  · 双击 Stock-P1.6-models.html，点「全称提示」，核对加提示前后逐组结果。
    只读实验记录，不会启用模型服务。没有个人资料或真实公告全文。
  · 拔掉副屏后若比例异常，在副窗点「重新适配副窗」。此操作会重开副窗。

复习上一版
  · 打开 Stock-P1.5-guide.pdf，第 2 页可跳到任一条试用路线。
  · 播放 Stock-P1.5-walkthrough.mp4，附简体中文字幕。00:15 开始核对两份
    文件，00:50 筛利润差额，00:57 验证实际公告日期。
  · 双击 Stock-P1.5-timing.html，查看各版的播放偏差、停顿和恢复。
    旧版的 13 组界面对照放在 Stock-P0-vs-P1.4.html。两个页面均可离线打开。
  · 无需登录、密钥、模型或付费服务。未附真实行情文件、模型权重或账户。
    演示看盘和账户采用虚构数据，无法实际交易。请勿据此做投资决策。

安装前
  若用过观潮 P1，先在「后台 → 后台连接 → 创建备份」保留旧资料，
  再退出旧版和旧后台。P1.9 至 P1.9.3 同为第 5 版数据库，换补丁不触发结构升级。
  更早的 P1 首次升级时另建迁移前备份。恢复副本保留投研记录，两种测试渠道均停用。
  回退应使用原版本和原备份。P0 的目录不同。
  本试用包未签名。确认来源可信后，在本说明所在的解压目录执行下面两行。
  这会检查随附文件的校验值，然后安装桌面包。Ubuntu 可能需从系统软件源
  补齐字体等依赖。桌面包内已带后台。另附的 stock-server 压缩包仅供独立部署。

sha256sum --check --strict SHA256SUMS &&
  sudo apt install ./guanchao-stock-p1-1.0.0-alpha.1.p1.9.3-linux-amd64.deb

用临时资料库试用
  在终端以普通用户运行下面两行。每次启动新建独立空库。
  系统可能清理临时目录，不要在此保存正式资料。

trial="$(mktemp -d /tmp/guanchao-example.XXXXXXXX)" &&
  GUANCHAO_HOME="$trial" guanchao-stock-p1

  · 文件。先在空个人库按 Ctrl K 搜「整表核对」。选择 examples 中的 01 和 02，
    核对 12 月 30 日相差的 1 分。切到「利润表」选 06 查看六行的重复与差额。
    此路径不保存版本。要试保存和回退，再看 examples/README.md。
  · 看盘。点「体验演示」，选澄远动力，选「收盘后 17:20」再按 W。
    查看成本和样本，按 Ctrl 2、Ctrl 3、Ctrl 4 看团队、实验与模拟账户。
  · 「投研演练」使用合成云端回执。早期版本的独立本机测试工具不参与团队研究或回退。
  · 两块屏幕缩放比例不同时，若拔屏后副窗比例失常，点「重新适配副窗」。

使用自己的资料
  退出临时库，再以普通用户执行 guanchao-stock-p1 打开持久库。
  只导入有权在本机使用的原始不复权日线。不要在持久库保存示例或账户信息。
  本机文件和演示库隔离。可手查延迟行情与历史日线。独立盘中比测仍为 0/5 天。
  安装、升级、测试和限制详见
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/running.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p19/patch3.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/market-quotes-p19.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p2/README.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p17/README.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p17/ubuntu-22.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p17/models.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p17/minutes.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p17/memory.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p16/README.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p15/performance.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p16/models.md
  https://github.com/agtaguero/Stock/blob/@COMMIT@/docs/evidence/p16/installed.md
