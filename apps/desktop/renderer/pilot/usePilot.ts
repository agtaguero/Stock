import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PilotStatus } from '@stock/contracts'
import { checkReply, commandFor, type PilotIntent } from './commands'

export type Dispatch = {
  disabled: boolean
  readOnly: boolean
  send: (intent: PilotIntent, afterRender?: () => void) => void
}

// Do not keep a reference to a write-capable callback in the historical view.
export const readOnly: Dispatch = { disabled: true, readOnly: true, send: () => {} }

export function usePilot(activePage = true) {
  // Entering the fixed monthly illustration from search needs no journal.
  // Once started, keep an in-flight operation alive across tab switches.
  const [started, start] = useState(activePage)
  useEffect(() => {
    if (activePage) start(true)
  }, [activePage])
  const [data, display] = useState<PilotStatus | null>(null)
  const [pending, setPending] = useState<'read' | 'command' | null>('read')
  const [error, warn] = useState('')
  const [source, setSource] = useState<'cloud' | 'follow' | null>(null)
  const confirmed = useRef<PilotStatus | null>(null)
  const active = useRef<symbol | null>(null)

  const after = useRef<(() => void) | undefined>(undefined)
  // The receipt can replace its own trigger. Restore focus once React has
  // committed that exact reply, regardless of worker latency or frame timing.
  useLayoutEffect(() => {
    const restore = after.current
    after.current = undefined
    restore?.()
  }, [data])

  const request = useCallback(
    async (intent?: PilotIntent, minimum?: number, afterRender?: () => void) => {
      const previous = confirmed.current
      if (active.current || (intent && !previous)) return false
      const id = Symbol()
      active.current = id
      setPending(intent ? 'command' : 'read')
      try {
        const result =
          intent && previous
            ? await window.guanchao.pilotCommand(commandFor(previous, intent))
            : await window.guanchao.pilot()
        if (active.current !== id) return false
        checkReply(previous, result, intent && previous ? previous.revision + 1 : minimum)
        confirmed.current = result
        after.current = afterRender
        display(result)
        setSource(!intent ? null : intent.action === 'run' ? 'cloud' : 'follow')
        warn('')
        return true
      } catch (cause) {
        if (active.current === id)
          warn(
            cause instanceof Error ? cause.message.replace(/^Error: /, '') : '本机后台未返回有效状态。',
          )
        return false
      } finally {
        if (active.current === id) {
          active.current = null
          setPending(null)
        }
      }
    },
    [],
  )

  useEffect(() => {
    if (!started) return
    void request()
    return () => {
      active.current = null
    }
  }, [request, started])

  const disabled = !data || !!pending || !!error
  return {
    data,
    pending,
    error,
    source,
    refresh: (minimum?: number) => request(undefined, minimum),
    dispatch: {
      disabled,
      readOnly: false,
      send: (intent: PilotIntent, afterRender?: () => void) => {
        if (!disabled) void request(intent, undefined, afterRender)
      },
    },
  }
}
