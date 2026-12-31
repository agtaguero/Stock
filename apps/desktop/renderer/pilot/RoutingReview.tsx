import { useState } from 'react'
import { Row } from '@stock/ui'
import data from '../../../../docs/evidence/p2/routing.json'
import { providers } from './formatting'
import type { Provider } from './cloudReports'
import './routing-review.css'

const scenarios = {
  tight: [
    '周额度收紧',
    '套餐内只剩 4 格。总监先用 2 格。B 比 A 先到期，优先取得余下 2 格。开放实验和资料整理都推迟。',
  ],
  paused: ['GPT 暂停', 'C 队直接读取获准的原始样本。四席反方各有自己的通道，不能代替经理签字。'],
  missing: [
    '目录少了首选',
    '找不到 O-1。只有公共整理预先允许改用同通道的 O-2。经理和同题对照不自动换型号。',
  ],
  revision: ['同名型号变更', 'O-1 的版本从 R1 变成 R2。原岗位需要重新验收，普通整理另有获准的候选。'],
  prohibited: [
    '百炼推理权待核',
    '目录里能看到 Q-1，但没有该工作区的推理许可记录。C、D 的反方待核，经理不能兼任。',
  ],
  unknown: ['周余量未知', '短期还有余量，周余量不明。暂停套餐路径，不自动购买点数、换账号或改用 API。'],
  switched: [
    '交接到独立主机',
    '桌面第一次核对通过。独立主机尚未单独获准使用套餐，交接前重新核对，原桌面的许可不能沿用。',
  ],
  normal: [
    '各项均已核对',
    '三路合成目录、身份、资料范围、岗位能力和虚构余量都已核对。通过预检仍不代表实际调用成功。',
  ],
} as const satisfies Record<keyof typeof data.scenarios, readonly [string, string]>
type Scenario = keyof typeof scenarios
type Seat = keyof typeof data.scenarios.normal.entries
const roles = {
  director: '投研总监',
  A: 'A 队经理',
  B: 'B 队经理',
  C: 'C 队经理',
  D: 'D 队实验',
  'A-counter': 'A 队反方',
  'B-counter': 'B 队反方',
  'C-counter': 'C 队反方',
  'D-counter': 'D 队反方',
  comparison: '同题对照',
  sort: '公共整理',
} as const satisfies Record<Seat, string>
const cases = Object.keys(scenarios) as Scenario[]
const labels: Record<string, string> = {
  cap: '额度不足',
  unknown: '余量未知',
  paused: '已暂停',
  rights: '推理权待核',
  scope: '新主机待核',
  catalogue: '目录缺项',
  revision: '版本变更',
}
const checks = {
  identity: '未核实登录身份',
  scope: '切换主机，原许可失效',
  entitlement: '套餐资格未获确认',
  research: '未授权研究',
  background: '未授权关窗后继续',
  send: '未授权外发资料',
  incomplete: '目录未收齐',
  catalogue: '目录缺少指定型号',
  revision: '版本和原验收记录不符',
  ability: '未通过只读工具测试',
  funds: '不能确认无额外扣款',
  unknown: '周余量未知',
  cap: '已到个人预留线',
  paused: '通道已暂停',
} as const satisfies Record<keyof typeof data.review, string>

function formula([left, personal, pending]: (number | null)[]) {
  if (left === null || personal === null || pending === null) return '余量未知'
  return [left, personal, pending].join(' − ') + ' = ' + Math.max(0, left - personal - pending) + ' 格'
}

export function RoutingReview() {
  const [mode, change] = useState<Scenario>('tight')
  const selected = data.scenarios[mode]
  const seats = Object.keys(selected.entries) as Seat[]
  const assigned = seats.reduce((n, key) => {
    const row = selected.entries[key]
    return n + (row.provider === 'openai' && row.selected ? row.units : 0)
  }, 0)
  return (
    <section className="cloud-study route-inspect" aria-label="云端岗位预检">
      <div>
        <h4>哪些任务可以继续？</h4>
        <label className="cloud-field">
          选择合成情景
          <select value={mode} onChange={e => change(e.target.value as Scenario)}>
            {cases.map(x => (
              <option key={x} value={x}>
                {scenarios[x][0]}
              </option>
            ))}
          </select>
        </label>
        <div className="cloud-recap" role="status" aria-atomic>
          <span>三路云端 · 本机推演</span>
          <strong>
            {selected.total} / {seats.length} 项通过预检
          </strong>
          <p>{scenarios[mode][1]}</p>
          <Row name="套餐短期">{formula(selected.short)}</Row>
          <Row name="套餐本周">{formula(selected.weekly)}</Row>
          <Row name="套餐拟用">{assigned} 格</Row>
        </div>
        <p>
          余量减去个人预留和在途占用，取短期与本周较小值。每格是虚构单位，与真实次数、金额无关。各通道单独核对。
        </p>
        <details className="cloud-detail">
          <summary>B 队单项拦截测试 · {Object.keys(data.review).length} 组</summary>
          <p>每次只改变一个条件，B 队不更换原定经理。以下各组都不发出请求。</p>
          <ol>
            {Object.entries(data.review).map(([key, value]) => (
              <li key={key}>{checks[value as keyof typeof checks]}</li>
            ))}
          </ol>
        </details>
      </div>
      <div className="route-list">
        <h4>按核对顺序</h4>
        <ol aria-label="各岗位预检结果">
          {seats.map(key => {
            const row = selected.entries[key]
            return (
              <li key={key} data-seat={key} data-held={!row.selected}>
                <b>{roles[key]}</b>
                <span>
                  {providers[row.provider as Provider]} · {row.target}
                </span>
                <strong>
                  {!row.selected
                    ? (labels[row.issue] ?? '待核')
                    : row.issue === 'alternative'
                      ? '改用 ' + row.selected
                      : '通过 · ' + row.units + ' 格'}
                </strong>
              </li>
            )
          })}
        </ol>
        <p>型号均为测试代号。这里只读合成记录，未登录、未外发、未扣费，不能产生交易指令。</p>
      </div>
    </section>
  )
}
