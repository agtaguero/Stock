import { useState } from 'react'
import { Segmented } from '@stock/ui'
import {
  lateProofs,
  periods,
  preview,
  states,
  type Period,
  type Format,
  type Proof,
  type Delivery,
} from './digest'
import './digest.css'

export default function DigestReview() {
  const [period, changePeriod] = useState<Period>('week')
  const [format, changeFormat] = useState<Format>('brief')
  const [gate, changeGate] = useState<Delivery>('current')
  const [proof, changeProof] = useState<Proof>('absent')
  const [position, changePosition] = useState(1)
  const late = lateProofs[position]
  const { result, reason } = preview(period, format, gate, proof)
  const info = periods[period]
  return (
    <section aria-label="日报与周报预览" className="digest-view">
      <div className="digest-grid">
        <div>
          <h4>期末能确认哪些提醒？</h4>
          <p>固定样例 M9 与 M10。模拟日报和周报分别开启，独立于当前 B 队开关与本人记录。</p>
          <Segmented
            label="报告日期"
            value={period}
            options={[
              ['first', '1 月 14 日'],
              ['second', '1 月 15 日'],
              ['week', '整周'],
            ]}
            onChange={v => {
              changePeriod(v)
              changeProof('absent')
            }}
          />
          <Segmented
            label="报告内容"
            value={format}
            options={[
              ['phone', '手机简讯'],
              ['brief', '邮件摘要'],
              ['detail', '完整事件表'],
            ]}
            onChange={v => {
              changeFormat(v)
              changeProof('absent')
            }}
          />
          <label className="digest-select">
            <span>交接检查</span>
            <select
              value={gate}
              onChange={e => {
                changeGate(e.target.value as Delivery)
                changeProof('absent')
              }}
            >
              {(Object.keys(states) as Delivery[]).map(k => (
                <option key={k} value={k}>
                  {states[k][0]}
                </option>
              ))}
            </select>
          </label>
          {format === 'detail' && (
            <label className="digest-select">
              <span>模拟身份检查</span>
              <select
                value={proof}
                disabled={gate !== 'current'}
                onChange={e => changeProof(e.target.value as Proof)}
              >
                <option value="absent">未核实</option>
                <option value="revoked">仅预览时通过</option>
                <option value="confirmed">两次均通过</option>
              </select>
            </label>
          )}
          <p>{reason} 所有时间按上海时间计算。</p>
        </div>
        <div className="digest-proof" aria-live="polite" aria-atomic="true">
          <p>{info.label}</p>
          <h4>{result ? result.title : '未交接报告'}</h4>
          {result ? (
            <>
              <div className="digest-body">{result.body}</div>
              <p>截至 {info.cutoff.slice(0, 10)} 00:00 前 · 本机复核</p>
              <div className="digest-facts">
                {[
                  ['提醒', result.notices],
                  ['交接', result.attempts],
                  ['送达证实', result.confirmed],
                  ['结果未知', result.unknown],
                  ['仅受理', result.accepted],
                  ['更正已送达', result.corrections],
                ].map(([label, value]) => (
                  <div key={label}>
                    <span>{label}</span>
                    <b>{value}</b>
                  </div>
                ))}
              </div>
              <p>
                {format === 'phone'
                  ? '手机只预览简讯，以上数字仅在本机展示。'
                  : '交接含重试，提醒按消息编号去重。'}{' '}
                已送达不代表本人已读。
              </p>
            </>
          ) : (
            <p>{reason}</p>
          )}
        </div>
      </div>
      <div className="digest-boundary">
        <div>
          <h4>邮件送达后，证明跨过零点</h4>
          <p>另取 M10.1 单独复验。1 月 15 日 09:30:40 已送达，改变获知证明的时间，观察日报和周报。</p>
          <Segmented
            label="收到证明的时刻"
            options={[
              ['0', '零点前一秒'],
              ['1', '零点整'],
              ['2', '零点后一秒'],
            ]}
            value={String(position)}
            onChange={v => changePosition(Number(v))}
          />
        </div>
        <div role="status" className="digest-late">
          <p>证明到达 {late.observed.slice(5, 19).replace('T', ' ')}</p>
          <b>当日日报　{late.daily ? '送达已证实' : '仅受理'}</b>
          <b>本期周报　{late.weekly ? '送达已证实' : '仅受理'}</b>
        </div>
      </div>
      <p>不回写日报，不改变原委托计时。仅预览离线合成消息。未连接邮箱或手机服务，不启动定时任务。</p>
    </section>
  )
}
