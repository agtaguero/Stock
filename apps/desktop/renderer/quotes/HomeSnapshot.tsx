import { lazy, Suspense, useId, useRef, useState } from 'react'
import type { useDeskQuery } from './useDeskQuery'
import './home-snapshot.css'

const SnapshotPanel = lazy(() => import('./StockSnapshot'))

export function HomeSnapshot({
  desk,
  pinned = false,
}: {
  desk: ReturnType<typeof useDeskQuery>
  pinned?: boolean
}) {
  const {
    codes,
    snapshot,
    snapshotError,
    busy,
    checkingSnapshot,
    cooldown,
    available,
    previous,
    now,
    prior,
  } = desk
  const [target, choose] = useState('')
  const hint = useId()
  const action = useRef<HTMLButtonElement>(null)
  if (!codes?.length) return null
  const multiple = pinned && codes.length > 1
  const code = multiple ? (codes.includes(target) ? target : '') : codes[0]
  const quote = available.find(q => q.symbol === code)
  const saved = snapshot?.symbol === code ? snapshot : undefined
  function dismiss() {
    desk.clearSnapshot()
    requestAnimationFrame(() => action.current?.focus({ preventScroll: true }))
  }
  const content = (
    <section className="home-snapshot" aria-label="首页单只快照">
      <div className="hs-actions">
        {multiple && (
          <select
            aria-label="快照代码"
            value={code}
            onChange={e => {
              desk.clearSnapshot()
              choose(e.target.value)
            }}
          >
            <option value="">选本页一只股票</option>
            {codes.map(c => (
              <option value={c} key={c}>
                {c}
              </option>
            ))}
          </select>
        )}
        <button
          ref={action}
          type="button"
          className="button"
          aria-describedby={hint}
          disabled={!code || busy || !!cooldown}
          onClick={() => void desk.requestSnapshot(code)}
        >
          {checkingSnapshot ? '正在查快照…' : saved ? '刷新个股快照' : '查询个股快照'}
        </button>
        {(saved || snapshotError || checkingSnapshot) && (
          <button type="button" className="link" onClick={dismiss}>
            {checkingSnapshot ? '取消并清除快照' : '清除快照'}
          </button>
        )}
        {saved && prior && (
          <button type="button" className="link" disabled={busy} onClick={desk.clearDaily}>
            {pinned ? '清除本页日线' : '只清日线'}
          </button>
        )}
      </div>
      <p id={hint} className="hs-hint">
        {code ? '只向 api.winmale.com 发送 ' + code.slice(0, 6) + '。' : '选择代码不会联网。'}
        赢麻了开放平台 · 按日缓存
      </p>
      {snapshotError && (
        <p role="alert" className="hs-issue">
          {snapshotError}
          {saved ? ' 保留上次快照。' : ' 没有填入快照。'}未自动重试。
        </p>
      )}
      {saved && (
        <Suspense fallback={<p role="status">正在展开快照…</p>}>
          {checkingSnapshot && <p className="hs-issue">正在刷新，以下为上次快照。</p>}
          <SnapshotPanel s={saved} quote={quote} pinned={pinned} priorDay={previous} now={now} />
        </Suspense>
      )}
    </section>
  )
  return pinned ? (
    <details
      className="pin-snapshot"
      onToggle={e => {
        if (!e.currentTarget.open) {
          desk.clearSnapshot()
          choose('')
        }
      }}
    >
      <summary>单只快照 · 可单独查询</summary>
      {content}
    </details>
  ) : (
    content
  )
}
