import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { homeFailureCategory, type GroupReply, type QuoteReply } from '@stock/contracts'
import { acceptPage, type Board } from './watchDesk'
import type { StockSnapshot, SnapshotReply } from '@stock/contracts'
import { snapshotUpdate } from './snapshotReview'
import { homeSnapshotAllowed, snapshotFailure } from './snapshotReply'

interface RecordPage {
  result?: Board
  issue?: string
  category?: string
  revision?: number
}

// Both home views use one in-flight guard. The transient editor clears its
// whole board on every text change, including an edit during an active request.
export function useDeskQuery(groups: string[][], mode: 'pinned' | 'single') {
  const [page, show] = useState(0)
  const [selected, pick] = useState('')
  const [seen, update] = useState<Record<number, RecordPage>>({})
  const [now, tick] = useState(Date.now)
  const [retryAt, retry] = useState(0)
  const [pending, setPending] = useState<'day' | 'snapshot' | null>(null)
  const [snapshot, saveSnapshot] = useState<StockSnapshot>()
  const [snapshotError, warnSnapshot] = useState('')
  const current = useRef<{ kind: 'day' | 'snapshot' } | null>(null)
  const busy = pending !== null
  const checkingSnapshot = pending === 'snapshot'
  const codes = groups[page]
  const prior = seen[page]
  const data = prior?.result?.page
  const available = data?.rows.flatMap(r => (r.quote ? [r.quote] : [])) ?? []
  const focus = available.find(q => q.symbol === selected)
  const cooldown = Math.max(0, Math.ceil((retryAt - now) / 1000))
  const hasResults = Object.keys(seen).length > 0 || !!snapshot || !!snapshotError
  const dates = new Set(available.map(q => q.bars[0].date))
  const previous = Boolean(pending === 'day' || prior?.issue)
  useEffect(() => {
    // The pinned calendar also shows today's schedule on an empty board.
    if (mode === 'single' && !cooldown && !hasResults) return
    const sync = () => tick(Date.now())
    const timer = window.setInterval(sync, cooldown ? 1000 : hasResults ? 15000 : 60000)
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [!!cooldown, hasResults, mode])
  function abort() {
    if (current.current) {
      current.current = null
      void window.guanchao.cancelQuote().catch(() => {})
    }
  }
  useLayoutEffect(() => abort, [])
  function switchTo(n: number) {
    if (current.current || n < 0 || n >= groups.length) return
    pick('')
    clearSnapshot()
    show(n)
    tick(Date.now())
  }
  function clearSnapshot() {
    if (current.current?.kind === 'snapshot') {
      abort()
      setPending(null)
    }
    saveSnapshot(undefined)
    warnSnapshot('')
  }
  function clearDaily() {
    if (current.current) return
    update(old => {
      const next = { ...old }
      delete next[page]
      return next
    })
    pick('')
  }
  function clear() {
    abort()
    update({})
    setPending(null)
    clearSnapshot()
    pick('')
  }
  async function requestSnapshot(symbol: string) {
    if (current.current || cooldown || !homeSnapshotAllowed(codes, symbol)) return
    const flight = { kind: 'snapshot' } as const
    const saved = snapshot?.symbol === symbol ? snapshot : undefined
    current.current = flight
    setPending('snapshot')
    saveSnapshot(saved)
    warnSnapshot('')
    tick(Date.now())
    const result: SnapshotReply = await window.guanchao
      .stockSnapshot(symbol)
      .catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (current.current !== flight) return
    current.current = null
    setPending(null)
    retry(result.retryAt ?? 0)
    tick(Date.now())
    if (!result.ok) return warnSnapshot(snapshotFailure(result))
    const issue = snapshotUpdate(result.snapshot, symbol, saved)
    if (issue) return warnSnapshot(issue)
    saveSnapshot(result.snapshot)
  }
  async function request() {
    if (!codes?.length || current.current || cooldown) return
    const flight = { kind: 'day' } as const
    current.current = flight
    setPending('day')
    tick(Date.now())
    const reply: QuoteReply | GroupReply = await (
      codes.length === 1 ? window.guanchao.onlineQuote(codes[0]) : window.guanchao.quoteGroup(codes)
    ).catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (current.current !== flight) return
    current.current = null
    setPending(null)
    retry(reply.retryAt ?? 0)
    tick(Date.now())
    const checked = acceptPage(codes, reply, prior?.result)
    if (!checked.accepted) {
      const category = homeFailureCategory(
        reply.ok ? 'page-check' : (reply.connection?.reason ?? reply.issue),
      )
      update(old => ({ ...old, [page]: { ...prior, issue: checked.reason, category } }))
      return
    }
    update(old => ({ ...old, [page]: { result: checked.value, revision: (prior?.revision ?? 0) + 1 } }))
    if (!checked.value.page.rows.some(row => row.quote && row.symbol === selected)) pick('')
  }

  return {
    page,
    codes,
    switchTo,
    selected,
    pick,
    now,
    prior,
    data,
    hasResults,
    available,
    focus,
    cooldown,
    busy,
    previous,
    snapshot,
    snapshotError,
    checkingSnapshot,
    requestSnapshot,
    clearSnapshot,
    clearDaily,
    dates,
    request,
    clear,
  }
}
