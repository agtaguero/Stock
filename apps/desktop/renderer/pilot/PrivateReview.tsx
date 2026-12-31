import { useState } from 'react'
import { Segmented } from '@stock/ui'
import data from '../../../../docs/evidence/p2/private.json'
import { difference, price } from './formatting'
import './private-review.css'

type Operation = keyof typeof data.probes
const operations = [
  ['read', '读取'],
  ['search', '检索'],
  ['cache', '缓存'],
  ['log', '日志'],
  ['export', '导出'],
] as const
const check = {
  read: '换到 B 队后，读取只返回 B 队自己的 1 条笔记。转述摘要另存，不含 A 队原文。',
  search: 'A 队用自己的关键词命中两条。B 队在同名课题中搜同一词，结果为零。',
  cache: 'A 队已有两条缓存。B 队首次查看为空，读过自己的笔记后只多一条。恢复副本先清空缓存。',
  log: '第一次进入 B 队时日志为空。之后只见 B 队自己的操作名，不记关键词、命中数或正文。',
  export: '换队后导出只返回 B 队的 1 条笔记。新任经理从空课题开始，本次未生成文件。',
} satisfies Record<Operation, string>
const topics = [
  ['0', '课题一'],
  ['1', '课题二'],
  ['2', '课题三'],
] as const
const titles = [
  '用户把 A 队观点转述给 B 队。B 队先收到摘要、后封存，损益照计，本题不进入 A、B 严格比较。',
  '同一计划同时研究的另一课题没有收到提示。两位经理都在交接前封存，原任期保留成绩。',
  '第 35 秒交接。第 36 秒才开新题。B 队新经理看不到旧笔记、旧日志或上一题的转述。',
] as const

export default function PrivateReview() {
  const [topic, select] = useState<'0' | '1' | '2'>('0')
  const [op, choose] = useState<Operation>('cache')
  const row = data.probes[op]
  const checks = [
    ['跨计划、团队、任期或课题', [row.plan, row.team, row.term, row.topic]],
    ['用途不符', Object.values(row.purpose)],
    ['新建凭证或不存在的课题', [row.new, row.absent]],
    ['换队或交接后的旧窗口', [row.old, row.handover]],
  ] as const
  const task = data.tasks[Number(topic)]!
  const { budget, totals } = data
  return (
    <section className="private-view" aria-label="换队与转述复查">
      <div className="pilot-intro">
        <h3>换队后，哪些结果还算独立？</h3>
        <span>
          虚构课题 · A、B 严格配对 {totals.strictAB} / {data.tasks.length} · 缺交 {totals.absent} 席
        </span>
      </div>
      <div className="pilot-split">
        <section aria-label="逐题核账">
          <Segmented label="核对课题" value={topic} options={topics} onChange={select} />
          <div aria-live="polite" aria-atomic="true" className="private-effect">
            <b>{task.comparableAB ? '纳入严格比较' : '单列干预'}</b>
            <span>{titles[Number(topic)]}</span>
          </div>
          <ul aria-label="逐队记录" className="private-ledger">
            {task.seats.map(s => (
              <li key={s.team}>
                <div className="private-team">
                  <strong>{s.team} 队</strong>
                  <small>第 {s.term} 任</small>
                </div>
                <div>
                  <b>{s.sealed === null ? '缺交' : `第 ${s.sealed} 秒封存`}</b>
                  <small>
                    {s.independent ? '独立提交' : s.sealed === null ? '保留费用' : '收到转述'}
                  </small>
                </div>
                <div className="private-cost">
                  <b>{difference(s.netFen)} 元</b>
                  <small>研究费 {price(s.feeFen)} 元</small>
                </div>
                {s.relay.map(r => (
                  <p className="private-relay" key={r.start}>
                    用户转述 · {r.source} 队 → {s.team} 队 · 第 {r.start} 秒起至第 {r.end} 秒截止前
                  </p>
                ))}
              </li>
            ))}
          </ul>
          <p className="pilot-hint">
            三个课题的九个席位合计模拟损益 {difference(totals.netFen)} 元，另记研究费{' '}
            {price(totals.feeFen)} 元。时间均从演练开始算起。此处只验证记录完整性。
          </p>
        </section>
        <section aria-label="换队检查">
          <h4>{data.checks.denied} 次越界尝试均被拦截</h4>
          <Segmented label="核对访问用途" value={op} options={operations} onChange={choose} />
          <p className="private-case" role="status">
            {check[op]}
          </p>
          <ul className="private-probes" aria-label="逐项拦截">
            {checks.map(([name, values]) => (
              <li key={name}>
                <span>{name}</span>
                <b>
                  {values.filter(Boolean).length} / {values.length}
                </b>
              </li>
            ))}
          </ul>
          <p className="pilot-hint">
            每项用途核对 12 次。主任务有 {budget.granted} 次检索机会，分给子任务 {budget.delegated}{' '}
            次，自己剩 {budget.retained} 次。子任务不能转授、读原文或跨队查询。
          </p>
          <p className="pilot-hint">
            本页只展示离线演练结果，不显示笔记或摘要原文。未验证真实账户权限，未调用云端。
          </p>
        </section>
      </div>
    </section>
  )
}
