import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@stock/client'
import type { Detail, Snapshot } from '@stock/contracts'
import { frameKey, loadFrame, updateRows } from './selection'
import type { Frame, View } from './selection'

// Store only complete responses. In-flight A → B → A requests never share promises.
function remember<T>(cache: Map<string, T>, key: string, value: T, limit = 24) {
  if (cache.size >= limit) cache.delete(cache.keys().next().value!)
  cache.set(key, value)
}

export function useFeed(view: View, ready: boolean, onTick: (at: string) => void) {
  const [last, setLast] = useState<Frame | null>(null)
  const [requestError, report] = useState<{ key: string; message: string } | null>(null)
  const [play, setPlay] = useState<Snapshot | null>(null)
  const [connection, setConnection] = useState<'online' | 'offline' | 'recovering' | 'done'>('online')
  const [available, setAvailable] = useState(true)
  const [revision, setRevision] = useState(0)
  const snapshots = useRef(new Map<string, Snapshot>())
  const details = useRef(new Map<string, Detail>())
  const { at, library } = view
  const key = frameKey(view)
  const snapshotKey = library + '|' + at
  const scope = useRef(0)
  const retry = useCallback(() => {
    details.current.clear()
    snapshots.current.clear()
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
    async function read() {
      const snap = snapshots.current.get(snapshotKey) ?? (await api.snapshot(at))
      if (!current()) return
      remember(snapshots.current, snapshotKey, snap, 12)
      const frame = await loadFrame(view, snap, async (symbol, time, period) => {
        const detailKey = [library, snap.dataset, snap.sequence, time, symbol, period].join('|')
        let result = details.current.get(detailKey)
        if (!result) {
          result = await api.detail(symbol, time, period)
          if (current()) remember(details.current, detailKey, result)
        }
        return result
      })
      if (!current()) return
      setLast(frame)
    }
    void read().catch(() => {
      if (!current()) return
      setPlay(null)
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
    let base = play
    const unsubscribe = api.stream(
      play,
      delta => {
        if (!active || delta.sequence <= base.sequence) return
        if (delta.dataset !== base.dataset || delta.at < base.at) {
          setPlay(null)
          setConnection('recovering')
          retry()
          return
        }
        base = {
          ...base,
          at: delta.at,
          sequence: delta.sequence,
          quotes: updateRows(base.quotes, delta.quotes),
          indices: updateRows(base.indices, delta.indices),
        }
        remember(snapshots.current, library + '|' + delta.at, base, 12)
        onTick(delta.at)
      },
      status => {
        if (!active) return
        setConnection(status)
        if (status === 'done') setPlay(null)
      },
      library,
    )
    return () => {
      active = false
      unsubscribe()
    }
  }, [play, library, onTick, retry])

  const current = last && last.cursor.library === library && ready ? last : null
  const error = requestError?.key === key ? requestError.message : ''
  const frame =
    current?.key === key ||
    (current &&
      (play || error) &&
      !view.replay &&
      !current.cursor.replay &&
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
    start: () => frame && setPlay(frame.snapshot),
    pause: () => setPlay(null),
  }
}
