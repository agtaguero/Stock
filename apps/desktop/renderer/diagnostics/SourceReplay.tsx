import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { SourceCheck } from '@stock/contracts'
import { IconButton } from '@stock/ui'

function describe(s: SourceCheck): [string, string] {
  switch (s.outcome) {
    case 'ok':
      if (!s.hasName) return ['缺少简称，价格有效', '代码和上市记录能确认证券身份，交易状态正常。']
      return [
        s.source === 'A' ? '主源报价已确认' : '备用源报价已确认',
        '时间和价格通过检查。切换来源时重新计算成交量基线。',
      ]
    case 'out_of_order':
      return ['主源迟到', '这笔价格早于已经收到的报价。保留较新的价格和原始时间。']
    case 'rate_limit':
      return ['主源限流', '主源暂停请求 30 秒。等待备用源确认期间，最后的价格只供查看。']
    case 'timeout':
      return ['备用源也超时', '两路均中断，暂停触发。旧价保留原时间，不当作新报价。']
    case 'probing':
      return ['第一次恢复检查', '需要间隔至少 10 秒的两次新报价才能恢复。第一次报价只用于检查。']
    case 'backfill':
      return ['事后补录', '原始时间早于收到时间。仅供历史复核，不改当时的画面，也不补发提醒。']
    case 'missing_price':
      return ['本次缺价', '交易状态正常。保留有时间的上次报价，本次没有价格可供计算。']
    case 'unknown':
      return ['交易状态未知', '尚无独立证据确认停牌。保留在应有覆盖范围内，暂停使用价格。']
    case 'suspended':
      return ['已确认停牌', '独立停牌记录已确认。暂停使用价格，从当前应有覆盖范围中排除。']
  }
}
const source = (id: string) => (id === 'A' ? '主源' : '备用源')
const price = (value: number | null) => (value === null ? '无价格' : value.toFixed(2) + ' 元')

function Reading({ data }: { data: SourceCheck }) {
  const [title, note] = describe(data)
  return (
    <>
      <div className="dc-fault-summary">
        <strong>{title}</strong>
        <span>{data.accepted ? '本次采纳' : '本次未采纳'}</span>
      </div>
      <div className="dc-quotes">
        <div>
          <div className="muted">本次输入 · {source(data.source)}</div>
          <strong>{price(data.price)}</strong>
          <div className="muted">{data.eventAt ? '发生于 ' + data.eventAt : '未收到新报价'}</div>
        </div>
        <div>
          <div className="muted">
            {data.usable ? '可用价格' : '仅供查看'} · {source(data.lastSource)}
          </div>
          <strong>{price(data.lastPrice)}</strong>
          <div className="muted">发生于 {data.lastAt}</div>
        </div>
      </div>
      <p>{note}</p>
    </>
  )
}

export function SourceReplay() {
  const [step, setStep] = useState(0)
  const [loaded, read] = useState<SourceCheck | null>(null)
  const [failed, fail] = useState(false)
  const [revision, retry] = useState(0)
  const current = loaded?.step === step ? loaded : null
  useEffect(() => {
    let active = true
    fail(false)
    void window.guanchao
      .sourceCheck(step)
      .then(row => {
        if (!active) return
        if (row.step !== step) fail(true)
        else read(row)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [step, revision])
  const last = (loaded?.steps ?? 1) - 1
  return (
    <section className="dc-scenario" aria-label="行情来源回放">
      <div className="dc-scenario-top">
        <strong>行情来源回放</strong>
        <span className="spacer" />
        <span>
          {current
            ? (current.eventAt ? '收到时间 ' : '检查时间 ') + current.at
            : failed
              ? '核对失败'
              : '正在核对'}
        </span>
      </div>
      <div className="dc-scenario-controls">
        <IconButton label="上一笔输入" disabled={!step} onClick={() => setStep(step - 1)}>
          <ChevronLeft size={16} />
        </IconButton>
        <input
          type="range"
          aria-label="来源回放进度"
          aria-valuetext={
            current ? '第 ' + (step + 1) + ' 笔，共 ' + current.steps + ' 笔，' + current.at : '核对中'
          }
          min={0}
          max={last}
          value={step}
          disabled={!loaded}
          onChange={event => setStep(event.currentTarget.valueAsNumber)}
        />
        <span className="muted">{loaded ? step + 1 + ' / ' + loaded.steps : '—'}</span>
        <IconButton label="下一笔输入" disabled={step >= last} onClick={() => setStep(step + 1)}>
          <ChevronRight size={16} />
        </IconButton>
      </div>
      <div
        className="dc-scenario-data"
        aria-live="polite"
        aria-atomic="true"
        aria-busy={!current && !failed}
      >
        {failed ? (
          <p>
            无法核对这笔报价。{' '}
            <button className="link" onClick={() => retry(value => value + 1)}>
              重试
            </button>
          </p>
        ) : (
          current && <Reading data={current} />
        )}
      </div>
    </section>
  )
}
