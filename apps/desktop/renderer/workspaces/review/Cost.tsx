import { useState } from 'react'
import type { TrialRecord } from '@stock/contracts'
import './cost.css'

export const pp = (bp: number) => (bp / 100).toFixed(bp % 10 === 0 ? 1 : 2)
export const pct = (bp: number) => pp(bp) + '%'
const cost = (t: TrialRecord) => t.slippageBp + t.commissionBp + t.stampBp

export function Cost({ trial: t }: { trial: TrialRecord }) {
  const fees = [
    ['滑点', t.slippageBp],
    ['佣金', t.commissionBp],
    ['印花税', t.stampBp],
  ] as const
  const largestFee = Math.max(1, ...fees.map(([, value]) => value))
  const total = cost(t)
  const scale = Math.max(t.grossBp, t.benchmarkBp, 1)
  const ratio = (n: number) => (100 * n) / scale + '%'
  return (
    <div className="cost-summary" role="group" aria-label={t.strategy + ' 成本拆解'}>
      <div className="cost-canvas">
        <span className="cost-target" style={{ bottom: ratio(t.benchmarkBp) }}>
          基准 {pct(t.benchmarkBp)}
        </span>
        <div className="cost-column gross" style={{ height: ratio(t.grossBp) }}>
          <b>+{pct(t.grossBp)}</b>
          <i />
        </div>
        <div className="cost-column expense" style={{ height: ratio(total), bottom: ratio(t.netBp) }}>
          <b>−{pp(total)}</b>
          <i />
        </div>
        <div className="cost-column net" style={{ height: ratio(t.netBp) }}>
          <b>+{pct(t.netBp)}</b>
        </div>
      </div>
      <div className="cost-axis">
        <span>扣费前</span>
        <span>总成本</span>
        <span>扣费后</span>
      </div>
      <div className="cost-caption">
        <strong>{pp(total)} 花在哪</strong>
        <span>单位为百分点</span>
      </div>
      {fees.map(([label, num]) => (
        <div className="fee-line" key={label}>
          <span>{label}</span>
          <i aria-hidden>
            <span style={{ width: (100 * num) / largestFee + '%' }} />
          </i>
          <b>{pp(num)}</b>
        </div>
      ))}
    </div>
  )
}

export function Rules({ trial: t }: { trial: TrialRecord }) {
  const checks = [
    ['扣费后为正', pct(t.netBp), t.netBp > 0],
    ['最大回撤', pct(t.drawdownBp) + ' / ' + pct(t.maxDrawdownBp), t.drawdownBp <= t.maxDrawdownBp],
    ['跑赢同期基准', pct(t.netBp) + ' / ' + pct(t.benchmarkBp), t.netBp > t.benchmarkBp],
    ['原始记录', t.unseen + ' / ' + t.required, t.unseen >= t.required],
  ] as const
  return (
    <div className="trial-rules">
      <h3>
        封存条件 · 通过 {checks.filter(row => row[2]).length} / {checks.length}
      </h3>
      {checks.map(([label, value, pass]) => (
        <div key={label}>
          <span>{label}</span>
          <b>{value}</b>
          <strong className={pass ? 'muted' : 'down'}>{pass ? '通过' : '未通过'}</strong>
        </div>
      ))}
      <p>当前独立次数待复核，封存成绩不变。</p>
    </div>
  )
}

export function WhatIf({ trial: t }: { trial: TrialRecord }) {
  const original = cost(t)
  const [estimate, set] = useState(original)
  const net = t.grossBp - estimate
  const edge = net - t.benchmarkBp
  const limit = t.grossBp - t.benchmarkBp
  return (
    <section className="cost-test" aria-label="成本试算">
      <h2>如果成本改变</h2>
      <p>只调整总成本，毛收益和基准保持不变。试算不写入实验记录，也不会改变账户目标。</p>
      <div className="what-if-grid">
        <div>
          <span>假设总成本</span>
          <strong>
            {pp(estimate)}
            <small> 个百分点</small>
          </strong>
        </div>
        <div>
          <span>扣费后</span>
          <strong>{pct(net)}</strong>
        </div>
        <div>
          <span>相对基准</span>
          <strong className={edge < 0 ? 'down' : edge > 0 ? 'up' : ''}>
            {edge === 0 ? '打平' : (edge > 0 ? '+' : '−') + pp(Math.abs(edge))}
            <small>{!!edge && ' 个百分点'}</small>
          </strong>
        </div>
      </div>
      <input
        aria-label="假设总成本"
        aria-valuetext={pp(estimate) + ' 个百分点'}
        type="range"
        min={0}
        max={240}
        step={1}
        value={estimate}
        onChange={e => set(Number(e.target.value))}
      />
      <div className="cost-limits">
        <span>0</span>
        <span>2.4 个百分点</span>
      </div>
      <p role="status">
        总成本{edge === 0 ? '刚好等于' : edge > 0 ? '低于' : '高于'} {pp(limit)} 个百分点，扣费后
        {edge === 0 ? '与基准打平。' : edge > 0 ? '跑赢基准。' : '仍落后基准。'}
      </p>
      <div className="archive-controls">
        <button className="button" onClick={() => set(limit)}>
          试算打平点
        </button>
        <button className="button" onClick={() => set(original)}>
          恢复原值 {pp(original)}
        </button>
      </div>
    </section>
  )
}
