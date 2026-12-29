import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { IconButton, Segmented, Sheet } from '@stock/ui'
import type { Alert, AlertActivity } from '@stock/contracts'
import { change } from '@stock/charts'
import { useDesktop } from '../stores/session'

// Guard both the request and the render. A notice arriving during playback
// must not become visible until the confirmed presentation time reaches it.
function useActivity() {
  const d = useDesktop()
  const { library, at } = d
  // The replay sheet receives the receipt history only. It does not request
  // current rule IDs or use those IDs to infer the outcome of a later crossing.
  const revision = d.view.replay ? -1 : (d.prefs?.revision ?? -1)
  const [generation, refresh] = useState(0)
  const [response, store] = useState<(AlertActivity & { error: boolean }) | null>(null)
  useEffect(() => {
    let current = true
    async function read() {
      const result: AlertActivity =
        revision < 0
          ? { library, at, revision, latest: [], recent: await window.guanchao.notices(library, at) }
          : await window.guanchao.alertActivity(library, at)
      if (
        result.library !== library ||
        result.at !== at ||
        result.revision !== revision ||
        !Array.isArray(result.latest) ||
        !Array.isArray(result.recent) ||
        result.latest.some(rule => rule.at > at) ||
        result.recent.some(row => row.at > at)
      ) {
        throw new Error('提醒记录与当前资料库或时点不一致')
      }
      if (current) store({ ...result, error: false })
    }
    void read().catch(() => {
      if (current) store({ library, at, revision, latest: [], recent: [], error: true })
    })
    return () => {
      current = false
    }
  }, [generation, library, at, revision])
  useEffect(() => {
    const read = () => refresh(n => n + 1)
    window.addEventListener('stock:alert', read)
    return () => window.removeEventListener('stock:alert', read)
  }, [])
  const visible =
    response?.library === library && response.revision === revision && response.at <= at
      ? response
      : null
  return { visible, library, at, retry: () => refresh(n => n + 1) }
}

function NoticeHistory({ activity }: { activity: ReturnType<typeof useActivity> }) {
  const { visible, library, at, retry } = activity
  const rows = visible?.recent ?? []
  return (
    <section className="notice-history">
      <h3>测试提醒记录</h3>
      <p className="muted">
        {library === 'demo' ? '演示库' : '个人库'} · 截至 {at} · 最近 50 条
      </p>
      {visible?.error ? (
        <button className="link" onClick={retry}>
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
  const activity = useActivity()
  const seen = new Map(activity.visible?.latest.map(row => [row.ruleId, row.at]))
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
        here.map(a => {
          const last = seen.get(a.id)
          const consumed = !!(a.once && last)
          const pending = !activity.visible || activity.visible.error
          const state = pending
            ? '正在核对'
            : consumed
              ? '单次提醒已结束'
              : !a.enabled
                ? '已暂停'
                : d.feed.connection === 'offline' || d.feed.connection === 'recovering'
                  ? '等待连接'
                  : d.feed.playing
                    ? '生效中'
                    : '等待播放'
          return (
            <div className="manage-row alert-rule" key={a.id}>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={a.enabled && !consumed}
                  disabled={disabled || consumed || pending}
                  onChange={() =>
                    void apply(alerts.map(x => (x.id === a.id ? { ...x, enabled: !x.enabled } : x)))
                  }
                />
                <span>
                  {rules[a.metric]} {a.direction === 'above' ? '上穿' : '下穿'}{' '}
                  {a.value.toLocaleString('zh-CN', { maximumFractionDigits: 10 })} {units[a.metric]}{' '}
                  {a.once === false ? '每次' : '仅首次'}
                  <span className="alert-state">
                    {activity.visible?.error ? '状态待核' : state}
                    {last ? ' · 上次触发 ' + last : pending ? '' : ' · 尚未触发'}
                  </span>
                </span>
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
          )
        })}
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
      <NoticeHistory activity={activity} />
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  )
}
