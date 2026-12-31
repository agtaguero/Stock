export const pilotPages = [
  ['study', 'B 队实验'],
  ['teams', '团队隔离'],
  ['cloud', '云端通道'],
  ['director', '总监复核'],
  ['month', '模拟月报'],
  ['follow', '通知演练'],
] as const

export type PilotPage = (typeof pilotPages)[number][0]

export const pilotSearch: { page: PilotPage; name: string; aliases: string[] }[] = [
  {
    page: 'study',
    name: '投研演练 · B 队实验',
    aliases: [
      'B队',
      '量化实验',
      '样本外',
      '扣费',
      '失败条件',
      '基准',
      '冻结假设',
      '近30天',
      '新盲样',
      '放量延续 v3.3',
      'N006',
      '低换手反转',
    ],
  },
  {
    page: 'teams',
    name: '团队隔离 · 封存与披露',
    aliases: [
      '独立封存',
      '留出',
      '复现',
      '私有空间',
      '配额与工具验证',
      '并发排队',
      '机动额度',
      '内置工具',
    ],
  },
  {
    page: 'cloud',
    name: '云端通道 · 合成回执测试',
    aliases: ['云端模型', '云模型', 'OpenAI', 'DeepSeek', '通义千问', 'Qwen', '故障测试'],
  },
  {
    page: 'director',
    name: '总监复核 · 目标、缺报与风控',
    aliases: ['总监', '缺报', '配置权限', '主动空仓', '调权', '再平衡', '团队权重', '组合裁剪'],
  },
  {
    page: 'month',
    name: '模拟月报 · 收件与逐日账户',
    aliases: ['二十日', '20日', 'B队月报', '期末净资产', '等待一分钟', '逐日账本', '第二天卖出'],
  },
  {
    page: 'follow',
    name: '通知演练 · 手机与邮件',
    aliases: [
      '测试收件箱',
      '手机通知',
      '邮件通知',
      '团队关注',
      '订阅',
      '撤单',
      '提醒延迟',
      '延迟对照',
      '消息预览',
      '手机简讯',
    ],
  },
]
