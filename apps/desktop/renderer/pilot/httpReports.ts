import evidence from '../../../../docs/evidence/p2/cloud-http.json'

export const labels = {
  'lost-end': [
    '结束后超时',
    '已读到回答结束标记，传输却没有正常结束。即使文字看似齐全，也先停在这一步。',
  ],
  limited: ['429 请求受限', '这一路要求稍后再试。等待时长只是服务提示，不代表可以自动重发。'],
  revoked: [
    '中途撤销本路',
    '发出后撤销了这一路的权限。后到的完整答复可以留存核对，不能据此继续研究。其他通道不会替它作答。',
  ],
  stopped: ['中途全部停止', '全局停止后，所有通道都不能继续研究。晚到的用量仍算在原先的任务上。'],
  whole: ['收到完整回执', '一次收到全部数据，服务响应与回答均已核对。仍需核对计量和现有权限。'],
  bytes: ['逐字节接收', '把每个字节分开发送，仍需还原同一份完整回答。按整段回答核对一次。'],
  pieces: ['分成多段接收', '每段最多 17 字节。分段与消息的起止位置不必重合。'],
  'other-success': ['202 只受理', '测试服务只确认受理，不能据此认定答卷完成。'],
  redirect: ['307 改到其他地址', '收到重定向后停止，不跟随地址，不向其他位置重复提交。'],
  login: ['401 身份待核', '本路身份未获确认。保持原任务待核，不读取其他账户。'],
  payment: ['402 付款提示', '本路要求核对付款。不会自动充值，也不会开通付费服务。'],
  scope: ['403 无权使用', '本路没有执行许可。不能临时扩大权限。'],
  timeout: ['408 请求超时', '请求超时，是否已被处理仍然未知。'],
  server: ['503 服务不可用', '服务暂不可用。提示等待期间不会换模型或再次发出。'],
  gateway: ['504 网关超时', '网关未能按时确认。不能假定服务方没有执行。'],
  media: ['不是事件流', '收到的类型与约定的事件流不符。正文不能当作答卷。'],
  encoding: ['编码不支持', '当前只核对未经压缩的事件流。收到其他编码时停止。'],
  twice: ['重复声明类型', '同一响应有两次类型声明，不选择其中一条继续读取。'],
  declared: ['声明长度超限', '消息声明超过 128 KiB 上限，在读取正文前停下。'],
  long: ['实收多于声明', '实际接收的字节多于约定长度，回答不能完整核对。'],
  short: ['实收少于声明', '传输结束时仍缺字节，不能据此核对答卷。'],
  overflow: ['流式累积超限', '累计内容超过 128 KiB，停止接收。'],
  broken: ['中途断开', '只读到一部分。没有用量凭证时仍要预留本次上限。'],
  'lost-header': ['未收到响应头', '请求已经交接，连响应头也没有拿到。不能假定没有消耗。'],
  cut: ['正文被截断', '连接结束时，回答还缺少完整的终止事件。'],
  'partial-timeout': ['读取中途超时', '回答尚未齐全，等到超时也没有收到余下的字节。'],
} as const
export const meterOptions = [
  ['first', '计量先到'],
  ['second', '回答接收结束后'],
  ['late', '重启后才补到'],
] as const
export type Order = (typeof meterOptions)[number][0]
export type Case = keyof typeof labels
export const scenarios = Object.keys(labels) as Case[]
export const total = evidence.rows.reduce((n, r) => n + r.runs, 0)
export const blocked = evidence.blockedBeforeSend

export function inspect(stage: 'tool' | 'verdict', id: Case, order: Order) {
  const key = evidence.rows.find(v => v.case === id)
  if (!key) return null
  const item = evidence.timelines[key.timeline]?.find(v => v.stage === stage && v.order === order)
  if (!item) return null
  const { atTakeover: before, after } = item
  const readings = [
    ['已核回答', 'streams', '份'],
    ['计量凭证', 'meters', '份'],
    ['周内已核', 'weekly', '格'],
    ['待核上限', 'held', '格'],
    ['占用并发', 'slots', '席'],
  ] as const
  const wait = key.waitSeconds
  const ready = key.ack === 'recorded'
  const allowed = item.applied
  const why = allowed
    ? stage === 'tool'
      ? '工具复算已通过，续问仍需单独申请。'
      : '六例扣费后 4.2%，低于 5.0% 基准。原研究仍未达标。'
    : !ready
      ? '没有合格答卷。核销用量不能替代完整回答。'
      : id === 'revoked' || id === 'stopped'
        ? '接管后仍然停用。已收到的用量照常核销。'
        : '接管时计量凭证还没到。补到后只核账，不追认旧结论。'
  return {
    label: labels[id][0],
    explain: labels[id][1],
    wait,
    ready,
    allowed,
    why,
    usable: item.usable,
    heading: allowed
      ? stage === 'tool'
        ? '可复核工具结果'
        : '采纳未达标结论'
      : ready
        ? '只核账，不续做'
        : '未取得合格答卷',
    rows: readings.map(([label, k, unit]) => ({
      label,
      at: before[k] + ' ' + unit,
      end: after[k] + ' ' + unit,
    })),
    cases: key.runs,
    applied: key.applied,
  }
}
