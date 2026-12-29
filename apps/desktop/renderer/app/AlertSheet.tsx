import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { IconButton, Segmented, Sheet } from '@stock/ui'
import type { Alert, Library, TestNotice } from '@stock/contracts'
import { change } from '@stock/charts'
import { useDesktop } from '../stores/session'

// Guard both the request and the render. A notice arriving during playback
// must not become visible until the confirmed presentation time reaches it.
function NoticeHistory() {
  const d = useDesktop()
  const { library, at } = d
  const [generation, refresh] = useState(0)
  const [response, store] = useState<{
    library: Library
    at: string
    rows: TestNotice[]
    error: boolean
  } | null>(null)
  useEffect(() => {
    let current = true
    window.guanchao
      .notices(library, at)
      .then(rows => {
        if (current) store({ library, at, rows, error: false })
      })
      .catch(() => {
        if (current) store({ library, at, rows: [], error: true })
      })
    return () => {
      current = false
    }
  }, [generation, library, at])
  useEffect(() => {
    const read = () => refresh(n => n + 1)
    window.addEventListener('stock:alert', read)
    return () => window.removeEventListener('stock:alert', read)
  }, [])
  const visible = response?.library === library && response.at <= at ? response : null
  const rows = visible?.rows.filter(row => row.at <= at) ?? []
  return (
    <section className="notice-history">
      <h3>测试提醒记录</h3>
      <p className="muted">
        {library === 'demo' ? '演示库' : '个人库'} · 截至 {at} · 最近 50 条
      </p>
      {visible?.error ? (
        <button className="link" onClick={() => refresh(n => n + 1)}>
          读取失败，重新加载
        </button>
      ) : !visible ? (
        <p className="muted">正在读取…</p>
      ) : !rows.length ? (
        <p className="muted">还没有触发记录。</p>
      ) : (
        <ul>
          {rows.map(entry => (
            <li key={entry.id}>
              <time>{entry.at}</time>
              <span>{entry.title}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
const rules = { price: '价格', change: '涨跌幅', volume: '成交量' }
const units = { price: '元', change: '%', volume: '股' }
export function AlertSheet() {
  const d = useDesktop()
  const q = d.current
  const [metric, setMetric] = useState<Alert['metric']>('price')
  const [once, setOnce] = useState(true)
  const [direction, setDirection] = useState<Alert['direction']>('above')
  const [value, setValue] = useState('')
  const [error, warn] = useState('')
  const alerts = d.prefs?.alerts ?? []
  const here = alerts.filter(a => a.symbol === q?.symbol)
  const disabled = d.saving || d.view.replay || !q
  const basis =
    metric === 'volume'
      ? d.item?.volume
      : metric === 'price'
        ? q?.price
        : q && Number(change(q.price, q.prevClose).toFixed(2))
  async function apply(entries: Alert[]) {
    const ok = await d.save({ alerts: entries })
    warn(ok ? '' : '未能保存，请重新打开核对。')
    return ok
  }
  return (
    <Sheet
      title={(q?.name ?? '') + ' · 提醒'}
      onClose={d.close}
      description="只在演示播放时检查越线，触发后在本窗口显示测试通知。回看不会触发提醒。"
      actions={
        <button className="button primary" onClick={d.close}>
          完成
        </button>
      }
    >
      {!d.view.replay && <h3>已保存的规则</h3>}
      {!d.view.replay && here.length === 0 && <p className="muted">这只股票还没有提醒。</p>}
      {!d.view.replay &&
        here.map(a => (
          <div className="manage-row" key={a.id}>
            <label className="check-row">
              <input
                type="checkbox"
                checked={a.enabled}
                disabled={disabled}
                onChange={() =>
                  void apply(alerts.map(x => (x.id === a.id ? { ...x, enabled: !x.enabled } : x)))
                }
              />
              {rules[a.metric]} {a.direction === 'above' ? '上穿' : '下穿'} {a.value} {units[a.metric]}{' '}
              {a.once === false ? '每次' : '仅首次'}
            </label>
            <span className="spacer" />
            <IconButton
              label={'删除提醒 ' + a.value}
              disabled={disabled}
              onClick={() => void apply(alerts.filter(x => x.id !== a.id))}
            >
              <Trash2 size={14} />
            </IconButton>
          </div>
        ))}
      {!d.view.replay && (
        <>
          <h3>新建规则</h3>
          <Segmented
            label="条件"
            value={metric}
            options={[
              ['price', '价格'],
              ['change', '涨跌幅'],
              ['volume', '成交量'],
            ]}
            onChange={next => {
              setMetric(next)
              setValue('')
            }}
          />
          <form
            className="group-form"
            onSubmit={async e => {
              e.preventDefault()
              if (!q || disabled) return
              const entry: Alert = {
                once,
                symbol: q.symbol,
                metric,
                direction,
                value: Number(value),
                enabled: true,
                id: crypto.randomUUID(),
              }
              if (await apply([...alerts, entry])) setValue('')
            }}
          >
            <select
              aria-label="触发方向"
              value={direction}
              onChange={e => setDirection(e.target.value as Alert['direction'])}
            >
              <option value="above">上穿</option>
              <option value="below">下穿</option>
            </select>
            <input
              type="number"
              aria-label={rules[metric] + '阈值'}
              min={metric === 'change' ? -1e14 : 0}
              max={1e14}
              step={metric === 'volume' ? 1 : 0.01}
              required
              value={value}
              placeholder={'当前 ' + (basis ?? '—')}
              onChange={e => setValue(e.target.value)}
            />
            <span>{units[metric]}</span>
            <button className="button primary" type="submit" disabled={disabled || alerts.length >= 200}>
              添加
            </button>
          </form>
          <label className="check-row">
            <input type="checkbox" checked={once} onChange={e => setOnce(e.target.checked)} />
            仅首次穿越
          </label>
          <p className="muted">单次提醒触发后，可删除并重新创建。</p>
          {alerts.length >= 200 && (
            <p className="muted">此库已保存 200 条规则，请先删除不再使用的规则。</p>
          )}
        </>
      )}
      <NoticeHistory />
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  )
}
