import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { homeFailureCategory, type GroupReply, type QuoteReply } from '@stock/contracts'
import { acceptPage, type Board } from './watchDesk'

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
  const [busy, setBusy] = useState(false)
  const current = useRef<object | null>(null)
  const codes = groups[page]
  const prior = seen[page]
  const data = prior?.result?.page
  const available = data?.rows.flatMap(r => (r.quote ? [r.quote] : [])) ?? []
  const focus = available.find(q => q.symbol === selected)
  const cooldown = Math.max(0, Math.ceil((retryAt - now) / 1000))
  const hasResults = Object.keys(seen).length > 0
  const dates = new Set(available.map(q => q.bars[0].date))
  const previous = Boolean(busy || prior?.issue)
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
    show(n)
    tick(Date.now())
  }
  function clear() {
    abort()
    update({})
    setBusy(false)
    pick('')
  }
  async function request() {
    if (!codes?.length || current.current || cooldown) return
    const flight = {}
    current.current = flight
    setBusy(true)
    tick(Date.now())
    const reply: QuoteReply | GroupReply = await (
      codes.length === 1 ? window.guanchao.onlineQuote(codes[0]) : window.guanchao.quoteGroup(codes)
    ).catch(() => ({ ok: false as const, issue: 'network' as const }))
    if (current.current !== flight) return
    current.current = null
    setBusy(false)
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
    dates,
    request,
    clear,
  }
}
