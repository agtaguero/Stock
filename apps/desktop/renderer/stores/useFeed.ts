import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@stock/client'
import type { Detail, Snapshot } from '@stock/contracts'
import { checkedFrame, detailKey, frameKey, loadFrame, mergeFocus, updateRows } from './selection'
import type { Frame, View } from './selection'

// Store only complete responses. In-flight A → B → A requests never share promises.
function present(frame: Frame, frames: Frame[]) {
  return [frame, ...frames.filter(value => value.key !== frame.key).slice(0, 7)]
}

function remember<T>(cache: Map<string, T>, key: string, value: T, limit = 24) {
  if (cache.size >= limit) cache.delete(cache.keys().next().value!)
  cache.set(key, value)
}

export function useFeed(view: View, ready: boolean, onTick: (at: string) => void) {
  // These entries point at immutable snapshots and details already validated
  // together. Selecting a warm frame need not unmount the chart for one paint.
  const [recent, setRecent] = useState<Frame[]>([])
  const [requestError, report] = useState<{ key: string; message: string } | null>(null)
  const [play, setPlay] = useState<Snapshot | null>(null)
  const [connection, setConnection] = useState<'online' | 'offline' | 'recovering' | 'done'>('online')
  const [available, setAvailable] = useState(true)
  const [revision, setRevision] = useState(0)
  const snapshots = useRef(new Map<string, Snapshot>())
  const details = useRef(new Map<string, Detail>())
  // Stock/period changes resubscribe from the most recent confirmed offset.
  const position = useRef<Snapshot | null>(null)
  const { at, library } = view
  const symbols = [view.symbol, ...view.compared].filter(Boolean).join(',')
  const period = view.compared.length ? '1d' : view.period
  const key = frameKey(view)
  const snapshotKey = library + '|' + at
  const scope = useRef(0)
  const retry = useCallback(() => {
    details.current.clear()
    snapshots.current.clear()
    setRecent(frames => frames.slice(0, 1))
    setRevision(v => v + 1)
  }, [])

  useEffect(
    () =>
      window.guanchao.onServer((online, changed) => {
        setAvailable(online)
        if (online && changed) retry()
      }),
    [retry],
  )

  useEffect(() => {
    if (!ready) return
    const epoch = ++scope.current
    const current = () => epoch === scope.current
    report(null)
    // A validated warm selection or a fully merged stream frame has already
    // been presented by this render. retry() always clears both maps first.
    const warm = recent.find(entry => entry.key === key)
    if (
      warm &&
      snapshots.current.get(snapshotKey) === warm.snapshot &&
      warm.data.every(
        detail =>
          details.current.get(detailKey(library, warm.snapshot, detail.quote.symbol, warm.period)) ===
          detail,
      )
    )
      return
    async function read() {
      const snap = snapshots.current.get(snapshotKey) ?? (await api.snapshot(at))
      if (!current()) return
      remember(snapshots.current, snapshotKey, snap, 12)
      const frame = await loadFrame(view, snap, async (symbol, time, period) => {
        const entry = detailKey(library, snap, symbol, period)
        let result = details.current.get(entry)
        if (!result) {
          result = await api.detail(symbol, time, period)
          if (current()) remember(details.current, entry, result)
        }
        return result
      })
      if (!current()) return
      setRecent(frames => present(frame, frames))
    }
    void read().catch(() => {
      if (!current()) return
      // A second outage may interrupt the read requested by a heartbeat.
      // Retain the user's play/pause intent. A verified next tick or the
      // bounded retry below will repopulate the frame from the same dataset.
      report({ key, message: '暂时无法确认行情与资料，请检查后台连接。' })
    })
    return () => {
      ++scope.current
    }
  }, [key, ready, revision])

  useEffect(() => {
    if (!requestError) return
    const timer = window.setTimeout(retry, 2000)
    return () => window.clearTimeout(timer)
  }, [requestError, retry])

  useEffect(() => {
    if (!play) return
    let active = true
    let base = position.current ?? play
    const unsubscribe = api.stream(
      base,
      (delta, updates) => {
        if (!active || delta.sequence <= base.sequence) return
        if (
          delta.dataset !== base.dataset ||
          delta.sequence !== base.sequence + 1 ||
          delta.at <= base.at
        ) {
          setPlay(null)
          setConnection('recovering')
          retry()
          return
        }
        const previous = base
        base = {
          ...base,
          at: delta.at,
          sequence: delta.sequence,
          quotes: updateRows(base.quotes, delta.quotes),
          indices: updateRows(base.indices, delta.indices),
          portfolio: delta.portfolio ?? base.portfolio,
          discoveries:
            delta.discoveries?.length && base.discoveries
              ? [...base.discoveries, ...delta.discoveries]
              : base.discoveries,
        }
        // A verified tick from the same dataset is newer evidence than a
        // failed background probe. Do not hide it for the full heartbeat period.
        setAvailable(true)
        position.current = base
        const merged: Detail[] = []
        for (const patch of updates) {
          const symbol = patch.quote.symbol
          const cached = details.current.get(detailKey(library, previous, symbol, patch.period))
          const next = mergeFocus(cached, patch, base)
          if (next && patch.period === period && next.bars.length) merged.push(next)
        }
        remember(snapshots.current, library + '|' + delta.at, base, 12)
        // Commit time and all displayed details together. If one stock cannot be
        // merged the normal read effect fetches the group at this exact tick.
        if (merged.length === updates.length && merged.length > 0) {
          try {
            const frame = checkedFrame({ ...view, at: delta.at }, base, merged)
            for (const next of merged)
              remember(details.current, detailKey(library, base, next.quote.symbol, period), next)
            ++scope.current
            setRecent(frames => present(frame, frames))
          } catch {
            // The full read independently checks quotes, timestamps and events.
          }
        }
        onTick(delta.at)
      },
      status => {
        if (!active) return
        setConnection(status)
        if (status === 'done') setPlay(null)
      },
      library,
      symbols ? { symbols: symbols.split(','), period } : undefined,
    )
    return () => {
      active = false
      unsubscribe()
    }
  }, [play, library, onTick, retry, symbols, period])

  const last = recent.find(entry => entry.key === key) ?? recent[0]
  const current = last && last.cursor.library === library && ready ? last : null
  const error = requestError?.key === key ? requestError.message : ''
  const frame =
    current?.key === key ||
    (current &&
      (play || error) &&
      !view.replay &&
      !current.cursor.replay &&
      current.cursor.at <= view.at &&
      current.cursor.symbol === view.symbol &&
      current.period === view.period &&
      !view.compared.length &&
      current.data.length === 1)
      ? current
      : null
  const snapshot =
    frame?.snapshot ??
    snapshots.current.get(snapshotKey) ??
    (current?.snapshot.at === at ? current.snapshot : null)
  return {
    frame,
    snapshot,
    error,
    retry,
    connection: !available ? 'offline' : play ? connection : error ? 'offline' : 'online',
    playing: !!play,
    start: () => {
      if (!frame) return
      position.current = frame.snapshot
      setPlay(frame.snapshot)
    },
    pause: () => setPlay(null),
  }
}
