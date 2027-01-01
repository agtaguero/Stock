import { useState } from 'react'
import { Row } from '@stock/ui'
import { PriorityReview } from './PriorityReview'
import archive from '../../../../docs/evidence/p2/reservations.json'
import routes from '../../../../docs/evidence/p2/routing.json'
import './reservation-review.css'

const scenes = {
  book: ['1 · 首次预留', '总监、两位经理、同题对照、D 队和整理共排入 6 项。此时还没有交给通道。'],
  slots: ['2 · 两席占满', '先交给总监和 B 队。A 队仍在等候，额度足够也不能占用第三个并发名额。'],
  partial: [
    '3 · B 队中断',
    'B 队只收到部分结果，仍占一个名额。总监已经核账 1 格，A 队才接到空出的名额。',
  ],
  recover: ['4 · 中断后重开', '只释放尚未交接的 4 格。A、B 两队共 4 格转为待核，保留两席，不重发。'],
  short: ['5 · 短期窗口更新', '总监的 1 格仍在本周账内。窗口更新不能冲掉 A、B 两笔待核。'],
  late: ['6 · B 队迟到回执', 'B 队确认用掉 1 格，释放多余的 1 格。相同回执再次到达时不会多扣。'],
  stop: ['7 · 停止后核账', '停止后才收到 A 队 2 格回执。合计本周已用 4 格。只核对占用，不采用结果。'],
} as const
const tasks: Record<number, string> = {
  11: '总监',
  4: 'B 队',
  5: 'A 队',
  3: '同题对照',
  2: 'D 队',
  1: '公共整理',
}
const events = archive.interruption.events
const { race, shrink, crash, independent } = archive
const scene = (i: number) => scenes[events[i].label as keyof typeof scenes]
const room = ([raw, personal, pending]: number[]) => raw - personal - pending
const available = routes.scenarios.normal

export function ReservationReview() {
  const [i, choose] = useState(3)
  const t = events[i]
  const held = t.waiting + t.sent + t.unknown
  const short = room(available.short) - t.short_spent - held
  const weekly = room(available.weekly) - t.weekly_spent - held
  const free = Math.min(short, weekly)
  return (
    <section className="cloud-study hold-study" aria-label="云端额度预留">
      <div>
        <h4>中断后，哪些额度还被占用？</h4>
        <label className="cloud-field">
          套餐演练进度
          <select value={i} onChange={e => choose(Number(e.target.value))}>
            {events.map((event, k) => (
              <option key={event.label} value={k}>
                {scene(k)[0]}
              </option>
            ))}
          </select>
        </label>
        <div className="hold-track">
          <div className="hold-progress" aria-hidden>
            {events.map((event, k) => (
              <i key={event.label} data-current={i === k} data-before={k < i} />
            ))}
          </div>
          <input
            type="range"
            min={0}
            max={events.length - 1}
            value={i}
            aria-label="切换预留步骤"
            aria-valuetext={scene(i)[0]}
            onChange={e => choose(Number(e.target.value))}
          />
        </div>
        <div className="hold-line">
          <span>首次预留</span>
          <span>演练第 {t.at - 100} 秒</span>
          <span>停止后核账</span>
        </div>
        <p>{scene(i)[1]}</p>
        <div className="hold-queue">
          <Row name="待交接">{t.queued.length ? t.queued.map(key => tasks[key]).join('、') : '无'}</Row>
          <Row name="重开后重复发出">{i >= 3 ? archive.interruption.replayed + ' 次' : '尚未重开'}</Row>
        </div>
        <p>
          短期与周窗口各先留出个人与其他任务的份额。本页每格为虚构用量。以 60
          秒为模拟短期，实际通道的窗口和额度未知。
        </p>
      </div>
      <div className="cloud-recap" role="status" aria-atomic>
        <span>套餐演练 · {scene(i)[0]}</span>
        <strong>{t.frozen ? '已停止' : t.slots === 2 ? '并发已满' : free + ' 格余量'}</strong>
        <div className="hold-meter" aria-label="本周 12 格的去向" role="img">
          {Array.from({ length: room(available.weekly) }, (_, k) => (
            <i
              key={k}
              data-tag={
                k < t.weekly_spent
                  ? 'spent'
                  : k < t.weekly_spent + t.unknown
                    ? 'unknown'
                    : k < t.weekly_spent + held
                      ? 'other'
                      : 'open'
              }
            />
          ))}
        </div>
        <div className="hold-key">
          <span>
            <i data-tag="spent" />
            已核 {t.weekly_spent}
          </span>
          <span>
            <i data-tag="unknown" />
            待核 {t.unknown}
          </span>
          <span>
            <i data-tag="other" />
            排队和在途 {t.waiting + t.sent}
          </span>
          <span>
            <i data-tag="open" />余 {weekly}
          </span>
        </div>
        <Row name="排队 / 在途 / 待核">
          {t.waiting} / {t.sent} / {t.unknown} 格
        </Row>
        <Row name="已占并发">{t.slots} / 2 席</Row>
        <Row name="短期余量">
          {room(available.short)} − {t.short_spent} − {held} = {short} 格
        </Row>
        <Row name="本周余量">
          {room(available.weekly)} − {t.weekly_spent} − {held} = {weekly} 格
        </Row>
        <p>
          {t.frozen ? '仍有余量也不再交接。' : '先减已核用量，再减排队、在途和待核。并发另算。'}
          本次为只读回放。
        </p>
      </div>
      <PriorityReview />
      <details className="hold-checks cloud-detail">
        <summary>另外四组核对 · 并发、余量收紧、进程退出与独立通道</summary>
        <div>
          <p>
            <b>争用最后两格</b>　{race.requested} 份申请各需 2 格，仅 {race.accepted} 份成功，重试新增{' '}
            {race.repeated} 份。
          </p>
          <p>
            <b>交接前收紧</b>　{shrink.weekly} − {shrink.personal} − {shrink.external} = {shrink.held}{' '}
            格，只保留{shrink.admitted.map(k => tasks[k]).join('和 ')}。释放另外 {shrink.released.length}{' '}
            份。
          </p>
          <p>
            <b>测试进程退出</b>　{crash.released} 份未交接任务释放，待核 {crash.unknown} 格。重启后重发{' '}
            {crash.retried} 次，最后实记 {crash.spent} 格。
          </p>
          <p>
            <b>单独暂停 GPT</b>　C 队经理与四个反方合计 {independent.finished.length}{' '}
            项仍能核账。DeepSeek 用 {independent.deepseek} 格，通义千问用 {independent.qwen} 格。
          </p>
        </div>
      </details>
    </section>
  )
}
