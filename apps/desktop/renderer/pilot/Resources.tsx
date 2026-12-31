import { useLayoutEffect, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import type { PilotResources } from '@stock/contracts'
import { Row } from '@stock/ui'
import { price, rate } from './formatting'

const checks: Record<PilotResources['checks'][number], string> = {
  code: '自定义代码',
  network: '联网',
  write: '写入',
  memory: '输入超出内存上限',
  timeout: '超时',
}

function Result({ value: r }: { value: PilotResources }) {
  return (
    <section className="pilot-resource-results" aria-label="配额与工具验证结果">
      <h4>
        日内研究请求 <small>共 {r.total} 次</small>
      </h4>
      <Row name="机构预留">{r.institution} 次</Row>
      <Row name="四队额度（次）">
        A {r.a}　B {r.b}　C {r.c}　D {r.d}
      </Row>
      <Row name="E 队从机动额度获配">{r.grantedE} 次</Row>
      <Row name="机动额度">
        {r.initialFree} → {r.remainingFree} 次
      </Row>
      <Row name="A、B、C 对照额度">
        {r.comparisonBefore} → {r.comparisonAfter} 次
      </Row>
      <h4>并发与队列</h4>
      <Row name="并发上限">{r.concurrency} 个任务</Row>
      <Row name="峰值">
        运行 {r.peakRunning}　排队 {r.peakQueued}
      </Row>
      <Row name="任务结果">
        完成 {r.completed}　取消 {r.cancelled}　失败 {r.failed}　待核 {r.unknown}
      </Row>
      <Row name="待核任务重复申请">{r.duplicateBlocked ? '已拦截' : '未拦截'}</Row>
      <Row name="E 队停用后申请">{r.disabledBlocked ? '已拦截' : '未拦截'}</Row>
      <h4>
        内置只读工具 <small>{r.tool}</small>
      </h4>
      <Row name="低于基准的占比">{rate(r.resultBp)}</Row>
      <p className="pilot-hint">
        单独使用四条合成收益，与 B 队六例分开。已拦截{r.checks.map(key => checks[key]).join('、')}。
      </p>
      <div className="pilot-footprint">
        <span>实际外发 {r.externalRequests} 次</span>
        <span>实际扣费 {price(r.spentFen)} 元</span>
      </div>
    </section>
  )
}

export function Resources() {
  const [result, display] = useState<PilotResources | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState('')
  const control = useRef<HTMLDetailsElement>(null)

  useLayoutEffect(() => {
    const section = control.current
    if (result && section?.open && section.contains(document.activeElement))
      section.scrollIntoView({ block: 'start' })
  }, [result])

  const run = async () => {
    if (busy) return
    setBusy(true)
    warn('')
    display(null)
    try {
      display(await window.guanchao.pilotResources())
    } catch (cause) {
      warn(cause instanceof Error ? cause.message : '未收到配额与工具验证结果。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="pilot-resources" ref={control}>
      <summary>配额与工具验证</summary>
      <p className="pilot-hint">
        单独模拟研究额度与排队。只运行固定内置工具，未启用生产沙箱。结果只在本页显示。
      </p>
      <button type="button" className="button" aria-disabled={busy} onClick={() => void run()}>
        <Play size={13} aria-hidden />
        运行配额与工具验证
      </button>
      <span role="status">{busy ? '正在本机验证…' : result ? '已收到本机结果' : ''}</span>
      {error && (
        <p role="alert" className="pilot-note">
          {error}
        </p>
      )}
      {result && <Result value={result} />}
    </details>
  )
}
