import type { PilotResearch } from '@stock/contracts'

export const channels = { phone: '手机', email: '邮件' } as const
export const providers = { openai: 'OpenAI', deepseek: 'DeepSeek', qwen: '通义千问' } as const
export const scenarios = {
  normal: '正常响应',
  no_key: '未配置密钥',
  quota: '额度不足',
  tool_denied: '工具未授权',
  stopped: '中途停止',
  revoked: '撤销权限',
  duplicate: '重复回执',
  timeout: '超时待核',
} satisfies Record<PilotResearch['cloud']['scenario'], string>

export const count = (n: number) => n.toLocaleString('zh-CN')
const fixed = (value: number) => (value / 100).toFixed(2).replace(/^-/, '−')
export const rate = (bp: number) => fixed(bp) + '%'
export const points = (bp: number) => (bp > 0 ? '+' : '') + fixed(bp)
export const price = (fen: number | null) => (fen == null ? '—' : fixed(fen))
export const difference = (fen: number | null) => (fen == null ? '—' : points(fen))

// Pilot timestamps carry their own offset. Show the recorded local time,
// never the time zone of the desktop running the demonstration.
export const stamp = (value: string) =>
  value.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})\+08:00$/, '$1 $2')

const shanghai = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
export const recordedAt = (utc: string) => shanghai.format(new Date(utc)).replaceAll('/', '-')
