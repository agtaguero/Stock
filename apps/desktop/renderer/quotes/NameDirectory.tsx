import { connectionMessage } from './connection'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Search, X, RefreshCw } from 'lucide-react'
import { Sheet, IconButton } from '@stock/ui'
import { shanghaiStamp, type DirectoryReply, type Exchange, type QuoteIssue } from '@stock/contracts'
import { markets, indexNames, localMatches, type Directories } from './directory'
import './directory.css'

const size = 7
const errors: Partial<Record<QuoteIssue, string>> = {
  clock: '本机时间异常，请检查时钟。',
  cancelled: '已取消载入。',
  format: '名录的市场、代码或格式未通过检查。',
  limit: '查询过于频繁，请稍后再试。',
  empty: '未收到适用的沪深 A 股名称。',
  timeout: '载入超时，请稍后手动重试。',
  busy: '上一笔查询尚未结束。',
}

interface Props {
  data: Directories
  keyword: string
  update: (data: Directories) => void
  cooldown: number
  retryAt: (time: number) => void
  pick: (symbol: string) => void
  close: () => void
}

function Results({
  names,
  keyword,
  waiting,
  pick,
}: {
  names: ReturnType<typeof indexNames>
  keyword: string
  waiting: boolean
  pick: Props['pick']
}) {
  const [page, turn] = useState(0)
  const rows = useMemo(() => localMatches(names, keyword), [names, keyword])
  const start = page * size
  const total = Math.ceil(rows.length / size)
  return (
    <>
      <div className="names-count">
        <b role="status">匹配 {rows.length} 条</b>
        <span>选中只填入代码，查价格需另点查询。</span>
      </div>
      {rows.length === 0 && <p>已载入的名录中未匹配。请核对简称、代码或市场。</p>}
      <div className="names-results" role="group" aria-label="匹配的证券">
        {rows.slice(start, start + size).map(entry => (
          <button
            key={entry.symbol}
            disabled={waiting}
            onClick={() => pick(entry.symbol)}
            onKeyDown={event => {
              if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
              event.preventDefault()
              const adjacent =
                event.key === 'ArrowDown'
                  ? event.currentTarget.nextElementSibling
                  : event.currentTarget.previousElementSibling
              if (adjacent instanceof HTMLButtonElement) adjacent.focus()
              else if (event.key === 'ArrowUp') document.getElementById('names-keyword')?.focus()
            }}
          >
            <strong>{entry.name}</strong>
            <span>{entry.symbol}</span>
            <small>{entry.listingDate ? '上市 ' + entry.listingDate : '上市日期待核'}</small>
            <ChevronRight size={15} aria-hidden />
          </button>
        ))}
      </div>
      {total > 1 && (
        <div className="names-pages">
          <button className="button" disabled={!page} onClick={() => turn(page - 1)}>
            上一页
          </button>
          <span aria-live="polite">
            {page + 1} / {total}
          </span>
          <button className="button" disabled={page + 1 >= total} onClick={() => turn(page + 1)}>
            下一页
          </button>
        </div>
      )}
    </>
  )
}

export default function NameDirectory({ data, keyword, update, cooldown, retryAt, pick, close }: Props) {
  const [word, type] = useState(keyword)
  const [busy, loading] = useState<Exchange>()
  const [error, warn] = useState('')
  const active = useRef(false)
  const hasNames = !!(data.SH || data.SZ)
  const names = useMemo(() => indexNames(data), [data])
  const field = useRef<HTMLInputElement>(null)
  useEffect(
    () => () => {
      if (active.current) {
        active.current = false
        void window.guanchao.cancelQuote().catch(() => {})
      }
    },
    [],
  )
  async function get(market: Exchange) {
    if (active.current || cooldown) return
    active.current = true
    loading(market)
    warn('')
    const result: DirectoryReply = await window.guanchao
      .stockDirectory(market)
      .catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (!active.current) return
    active.current = false
    loading(undefined)
    retryAt(result.retryAt ?? 0)
    const previous = data[market]
    const failed = (message: string) =>
      warn(markets[market] + ' · ' + message + (previous ? ' 保留上次名录。' : ''))
    if (!result.ok)
      return failed(
        connectionMessage(result, errors[result.issue] ?? '目前无法获取名录，可直接输入代码查行情。'),
      )
    const info = result.directory
    if (
      info.market !== market ||
      info.source !== 'tickflow-free/instruments' ||
      info.scope !== 'personal-display' ||
      info.requestedAt < (previous?.checkedAt ?? 0) ||
      info.receivedAt < info.requestedAt ||
      info.checkedAt < info.receivedAt
    )
      return failed('市场或时刻不符。')
    update({ ...data, [market]: info })
    field.current?.focus()
  }
  return (
    <Sheet title="按名称找代码" className="names-sheet" onClose={close}>
      <p className="muted">
        手动从 TickFlow 免注册服务载入单个市场的股票名录。只发送市场与股票类型，搜索词和收藏留在本机。
      </p>
      <div className="names-markets">
        {(['SH', 'SZ'] as const).map(m => {
          const existing = data[m]
          return (
            <section key={m} aria-label={markets[m] + '名录'}>
              <button
                className={'button' + (existing ? '' : ' primary')}
                disabled={!!busy || !!cooldown}
                onClick={() => void get(m)}
              >
                {existing && <RefreshCw size={13} aria-hidden />}
                {busy === m ? '正在载入' : existing ? '更新' : '载入'}
                {markets[m]}
              </button>
              {existing ? (
                <>
                  <b>
                    {existing.entries.length} 条 · 排除 {existing.excluded} 条
                  </b>
                  <small>
                    本机收到 <time>{shanghaiStamp(existing.receivedAt)}</time>
                  </small>
                </>
              ) : (
                <span>尚未载入</span>
              )}
            </section>
          )
        })}
      </div>
      {cooldown > 0 && <p role="status">{cooldown} 秒后可手动重试。</p>}
      {busy && (
        <p role="status">
          正在载入{markets[busy]}名录。
          <button className="link" onClick={() => void window.guanchao.cancelQuote().catch(() => {})}>
            取消载入
          </button>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="online-field names-search">
        <Search size={16} aria-hidden />
        <input
          data-first
          id="names-keyword"
          ref={field}
          value={word}
          maxLength={32}
          autoComplete="off"
          spellCheck={false}
          aria-label="本机搜索简称或代码"
          placeholder="输入简称或代码，如 银行 或 600"
          onChange={e => type(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || busy) return
            if (e.key === 'ArrowDown' || e.key === 'Enter') {
              e.preventDefault()
              const first = e.currentTarget
                .closest('dialog')
                ?.querySelector<HTMLButtonElement>('.names-results button')
              first?.focus()
            }
          }}
        />
        {word && (
          <IconButton
            label="清空搜索词"
            onClick={() => {
              type('')
              field.current?.focus()
            }}
          >
            <X size={14} />
          </IconButton>
        )}
      </div>
      {hasNames ? (
        <Results
          key={word + '-' + (data.SH?.checkedAt ?? 0) + '-' + (data.SZ?.checkedAt ?? 0)}
          names={names}
          keyword={word}
          pick={pick}
          waiting={!!busy}
        />
      ) : (
        <p className="names-tip">先载入沪市或深市名录，再按简称或代码查找。输入文字不会联网。</p>
      )}
      <footer>
        <span>仅供个人查阅。当前名录不能证明历史成分或可交易状态。关闭行情面板即清除。</span>
        {hasNames && (
          <button
            className="button"
            disabled={!!busy}
            onClick={() => {
              type('')
              warn('')
              update({})
              field.current?.focus()
            }}
          >
            清除名录
          </button>
        )}
      </footer>
    </Sheet>
  )
}
