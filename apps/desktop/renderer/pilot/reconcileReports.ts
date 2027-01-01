import evidence from '../../../../docs/evidence/p2/reconcile.json'
import type { Provider } from './cloudReports'

export const stages = [
  ['tool', '工具申请'],
  ['verdict', '结论续问'],
] as const
export type Stage = (typeof stages)[number][0]
export const progress = [
  ['sent', '已交接，两份都没到'],
  ['stream', '只有完整回答'],
  ['meter', '只有用量凭证'],
  ['both', '两份已齐，尚未提交'],
  ['done', '已经提交'],
] as const
export type Point = (typeof progress)[number][0]
type Reading = Omit<(typeof evidence.interruptions)['tool-sent']['openai']['end'], 'closed'>
export function totals(s: Reading) {
  const pending = s.calls > s.streams
  return [
    pending ? (s.tokens ? s.tokens + ' + 待核' : '待核') : s.tokens + '',
    s.weekly + ' 格',
    s.short + ' 格',
    s.held + ' 格',
    s.slots + ' 席',
    s.tools + ' 次',
    s.conclusions + ' 次',
  ] as const
}

const labels = [
  '回答 token',
  '周内已核',
  '短期已核',
  '待核上限',
  '占用并发',
  '完成复算',
  '采纳结论',
] as const
export function recovery(provider: Provider, stage: Stage, point: Point) {
  const data = evidence.interruptions[`${stage}-${point}`][provider]
  const before = totals(data.restart),
    after = totals(data.end)
  const complete = data.end.usable
  const finished = data.restart.usable
  const change = stage === 'tool' && data.restart.tools > 0
  const title = finished
    ? '保留已核对的结论'
    : change
      ? '继续核对续问'
      : complete
        ? stage === 'tool'
          ? '可复算，再续问'
          : '可核对结论'
        : '只补账，不续做'
  const detail = finished
    ? '结论已在退出前提交。相同凭证再次到达，工具和结论都不会重复执行。'
    : change
      ? '六例已复算，接管后再次核权，只交接结论续问。'
      : complete
        ? '退出前已同时保存完整回答与独立用量凭证。接管后重新检查权限，手动确认才继续。'
        : '退出前证据不全。后来补齐只核对用量，原步骤不重发，迟到的回答不写入结论。'
  const proof = [
    ['完整回答', data.stream],
    ['用量凭证', data.meter],
  ].map(([name, value]) => ({
    name,
    early: value === 'duplicate',
    text: value === 'duplicate' ? '已收到' : '待补',
  }))
  const rows = labels.map((name, i) => ({ name, early: before[i], late: after[i] }))
  return { data, proof, rows, detail, title, complete, finished, compete: evidence.concurrent[provider] }
}

export function normal(provider: Provider) {
  const names = {
    'stream-stream': '回答、回答',
    'stream-meter': '回答、凭证',
    'meter-stream': '凭证、回答',
    'meter-meter': '凭证、凭证',
  }
  return (Object.keys(names) as (keyof typeof names)[]).map(k => {
    const trial = evidence.orders[k][provider]
    return {
      name: names[k],
      first: trial.intermediate[0].held,
      second: trial.intermediate[1].held,
      end: trial.end,
    }
  })
}
