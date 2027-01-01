import { useState } from 'react'
import { Row, Segmented } from '@stock/ui'
import { samples } from '../../../../docs/evidence/p2/c-challenge.json'
import { challenge, arrivalSeconds, type Stamp, type Disposition } from './cChallenge'
import './cloud-review.css'
import './reservation-review.css'

const names = ['研究答卷', '研究计量', '反方初稿', '反方计量']
const actions = [
  ['sign', '尝试签署'],
  ['skip', '经理缺席'],
  ['stop', '采用前撤权'],
] as const
const second = (t: number | null) => (t === null ? '—' : '第 ' + t + ' 秒')

function Footing() {
  const [index, setIndex] = useState(0)
  const row = samples[index]
  return (
    <div className="day-routes">
      <h4>六例量能 · B 与 C</h4>
      <label className="cloud-field">
        查看样本
        <select value={index} onChange={e => setIndex(e.currentTarget.selectedIndex)}>
          {samples.map((s, i) => (
            <option key={s.sample} value={i}>
              {s.sample} · 尚差 {s.gap.toLocaleString('zh-CN')} 股
            </option>
          ))}
        </select>
      </label>
      <Row name="前五日均量">
        {(row.before.reduce((v, n) => v + n, 0) / 5).toLocaleString('zh-CN')} 股
      </Row>
      <Row name="当日成交量">{row.volume.toLocaleString('zh-CN')} 股</Row>
      <Row name="B 队两倍门槛">{row.double.toLocaleString('zh-CN')} 股</Row>
      <Row name="C 队三倍门槛">{row.triple.toLocaleString('zh-CN')} 股</Row>
      <Row name="距三倍还差">{row.gap.toLocaleString('zh-CN')} 股</Row>
      <p className="pilot-hint">
        六例都达到两倍，未达到三倍。B 队扣费后为 4.2%，低于 5.0% 的基准。没有新样本、委托或操作提醒。
      </p>
    </div>
  )
}

export default function CChallengeReview() {
  const [stamps, setStamps] = useState<Stamp[]>([154, 154, 156, 157])
  const [at, move] = useState(160)
  const [action, setAction] = useState<Disposition>('sign')
  const { record: r, issued, usable, calls } = challenge(stamps, at, action)
  const [draft, opponent, review] = r.sealed
  const title =
    at < 160
      ? '尚未公开'
      : usable
        ? '已签署「保持观察」'
        : issued === null
          ? '初稿凭证不齐'
          : action === 'skip'
            ? '经理未签署'
            : r.signed === null
              ? '未赶上签署截止时间'
              : '已签署，暂停采用'
  const detail =
    at < 160
      ? '第 160 秒才公开，反方在两份初稿都封存后才可看到主张。'
      : usable
        ? '反方已复核全部六例，均未达到 C 队的三倍量要求。'
        : issued === null
          ? '缺少答卷或独立计量，不向反方展示研究判断。'
          : action === 'skip'
            ? '研究完成后仍须原经理亲自签署。'
            : r.signed === null
              ? '经理还需一秒，第 160 秒签署已来不及。将四项凭证都调至第 156 秒或更早再看。'
              : '撤权后仍保留原签署时刻和用量，不再展示复核结果。'
  return (
    <section className="day-limits" aria-label="C 队独立反证">
      <div className="pilot-intro">
        <h3>C 队独立反证</h3>
        <span>六例重查 · 无 GPT · 固定回执</span>
      </div>
      <Segmented label="经理情景" value={action} options={actions} onChange={setAction} />
      <p className="pilot-hint">
        第 101 秒同时交给 DeepSeek
        研究岗和通义千问反方。各看同一组虚构成交量，初稿互不可见。这里不连接云端。
      </p>
      <div className="priority-columns">
        <div>
          <div className="day-list">
            {names.map((name, i) => (
              <label className="cloud-field" key={name}>
                {name}
                <select
                  value={String(stamps[i])}
                  onChange={e => {
                    const value = arrivalSeconds[e.currentTarget.selectedIndex]
                    setStamps(stamps.map((s, j) => (j === i ? value : s)))
                  }}
                >
                  {arrivalSeconds.map(t => (
                    <option value={String(t)} key={String(t)}>
                      {t === null ? '缺失' : second(t)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <label className="hold-track">
            <span className="hold-line">
              <b>{second(at)}</b>
              <span>第 160 秒截止</span>
            </span>
            <input
              type="range"
              min={153}
              max={160}
              aria-label="查看时点"
              value={at}
              aria-valuetext={second(at)}
              onChange={e => move(e.currentTarget.valueAsNumber)}
            />
          </label>
          <div className="priority-summary" role="status" aria-atomic="true">
            <strong>{title}</strong>
            <span>{detail}</span>
            <b>
              已交接 {calls} 次 · 已核销 {r.settled} 次 · 待核 {r.pending} 次
            </b>
            <span>C 队当日余 {r.available} 次。缺计量时每笔仍占两格。</span>
          </div>
        </div>
        <div className="day-routes">
          <h4>先封存，再追加复核</h4>
          <Row name="研究初稿封存">{second(draft)}</Row>
          <Row name="反方初稿封存">{second(opponent)}</Row>
          <Row name="反方获知主张">{second(issued)}</Row>
          <Row name="追加复核完成">{second(review)}</Row>
          <Row name="经理签署">{second(r.signed)}</Row>
          {usable ? (
            <Footing />
          ) : (
            <p className="pilot-hint">
              追加交接、复核、签署分别需要一秒。缺少任何一步都不能采用。日次数和通道格数是两种独立的合成额度。
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
