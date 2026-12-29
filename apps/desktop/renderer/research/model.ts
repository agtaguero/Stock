import type {
  ResearchCommand,
  ResearchPlan,
  ResearchStatus,
  ResearchOptions,
  ResearchPermissions,
} from '@stock/contracts'

export type Permission = keyof ResearchPermissions
export const permissions: [Permission, string, string][] = [
  ['research', '研究', 'A 队核对财报、复算金额、封存两版结论'],
  ['send', '把资料发给模型', '仅预览字段，演示资料禁止外发'],
  ['background', '关窗后继续', '主窗口关闭后，在本次授权期内继续'],
  ['pay', '额外付费', '只演练模拟记账，真实付费始终关闭'],
  ['search', '网页搜索', '仅预览，未开放联网查询'],
  ['writeTools', '写工具', '仅预览，使用内置复算工具'],
  ['trade', '模拟操盘', '仅预览，不创建账户或委托'],
]
export const phases: Record<ResearchPlan['phase'], string> = {
  draft: '未启动',
  running: '运行中',
  paused: '已暂停',
  stopped: '已停止',
  revoked: '已撤权',
  completed: '已完成',
  expired: '已到期',
}
export const actions: Record<ResearchCommand['action'], string> = {
  save: '只保存',
  start: '启动演练',
  pause: '暂停 A 队',
  resume: '继续 A 队',
  stop: '停止计划',
  revoke: '撤回授权',
  reconcile: '核对回执',
}
export const recipients: Record<ResearchOptions['recipient'], string> = {
  fixture: '离线固定回执',
  subscription: '个人订阅',
  api: '独立 API',
  independent: 'C 队独立供应商',
}
export const scenarios: Record<ResearchOptions['scenario'], string> = {
  normal: '公告重投与更正',
  limited: '模拟限流',
  startup: '模拟启动失败',
  unknown: '模拟结果不明',
  partial: '模拟回答截断',
  mismatch: '模拟金额单位错误',
}
export const areas = [
  ['plan', '计划与授权'],
  ['queue', '运行队列'],
  ['reports', '研究报告'],
  ['billing', '账单'],
  ['log', '日志'],
] as const
export type Area = (typeof areas)[number][0]

export const yuan = (fen: number) => '¥' + (fen / 100).toFixed(2)
export const clock = (value: string) => value.slice(11, 19)
export const dateTime = (value: string) => value.slice(5, 10) + ' ' + clock(value)
export const isActive = (p: ResearchPlan) => p.phase === 'running' || p.phase === 'paused'

export function optionsOf(plan: ResearchPlan): ResearchOptions {
  const { permissions, recipient, minutes, budgetFen, scenario } = plan.options
  return {
    permissions: {
      research: false,
      send: false,
      pay: false,
      search: false,
      background: false,
      writeTools: false,
      trade: false,
      ...permissions,
    },
    recipient: recipient ?? 'fixture',
    minutes: minutes ?? 30,
    budgetFen: budgetFen ?? 0,
    scenario: scenario ?? 'normal',
  }
}

export function acceptState(previous: ResearchStatus | null, next: ResearchStatus) {
  if (!previous) return true
  if (previous.database !== next.database || previous.location !== next.location) return false
  if (next.plan.serial !== previous.plan.serial) return next.plan.serial > previous.plan.serial
  return next.confirmed >= previous.confirmed
}
export function nextStep(p: ResearchPlan) {
  if (p.phase === 'paused') return '恢复前将重新核对授权'
  if (p.phase !== 'running') return p.phase === 'draft' ? '等待明确启动' : '本次计划没有新任务'
  if (p.jobs.some(j => j.stage === 'unknown')) return '核对回执后继续，不会重发'
  if (p.retryAt) return '计划重试时间 ' + clock(p.retryAt) + ' · 以后台回执为准'
  if (p.jobs.at(-1)?.stage === 'done') return '等待下一次投递'
  return '后台自动推进'
}

// Plan numbers are append-only, contiguous and start at one. Cap work and DOM
// size even when the account has years of older plans. The server must still
// confirm the exact requested record, identity and location before display.
export function planPage(current: number, selected: number | null) {
  const width = 20
  const offset =
    selected === null || selected < 1 || selected >= current
      ? 0
      : Math.floor((current - 1 - selected) / width) * width
  const first = current - 1 - offset
  const ids = Array.from({ length: Math.min(first, width) }, (_, i) => first - i)
  return {
    ids,
    earlier: first > width ? first - width : null,
    later: offset > 0 ? first + width : null,
  }
}
