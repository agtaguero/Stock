import { useCallback, useEffect, useRef, useState } from 'react'
import type { ResearchCommand, ResearchReceipt, ResearchStatus } from '@stock/contracts'
import { acceptState, isActive } from './model'

export type Pending = { command: ResearchCommand; sent: string }
type Ack = { receipt: ResearchReceipt; sent: string }
const key = (database: string) => 'stock.offline.research.pending.' + database

// Contains only an operation id and rehearsal settings, never credentials or evidence.
// Reopening the sheet can query a lost receipt, but never resends automatically.
function pendingFor(database: string): Pending | null {
  try {
    const raw = sessionStorage.getItem(key(database))
    if (!raw) return null
    const value = JSON.parse(raw) as Pending
    return value?.command?.database === database &&
      typeof value.sent === 'string' &&
      typeof value.command.operation === 'string'
      ? value
      : null
  } catch {
    return null
  }
}

const message = (e: unknown) =>
  e instanceof Error ? e.message.replace(/^Error: /, '') : '未收到有效回执'
const sentAt = () => new Date().toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' })

export function useResearch() {
  const [data, setData] = useState<ResearchStatus | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [ack, setAck] = useState<Ack | null>(null)
  const [error, setError] = useState('')
  const [refusal, decline] = useState('')
  const [sending, setSending] = useState(false)
  const previous = useRef<ResearchStatus | null>(null)
  const intent = useRef<Pending | null>(null)
  const epoch = useRef(0)
  const busy = useRef(false)

  const accept = useCallback((result: ResearchStatus) => {
    if (
      previous.current &&
      (previous.current.database !== result.database || previous.current.location !== result.location)
    ) {
      setError('后台位置或资料库已改变，请关闭后重新核对。')
      return
    }
    if (acceptState(previous.current, result)) {
      previous.current = result
      setData(result)
      setError('')
    }
    const received = result.receipt
    const request = intent.current
    if (
      request &&
      received &&
      received.operation === request.command.operation &&
      received.action === request.command.action
    ) {
      setAck({ receipt: received, sent: request.sent })
      setPending(null)
      intent.current = null
      sessionStorage.removeItem(key(result.database))
    }
  }, [])

  const query = useCallback(async () => {
    if (busy.current) return
    const id = ++epoch.current
    busy.current = true
    try {
      const result = await window.guanchao.research({ operation: intent.current?.command.operation })
      if (id !== epoch.current) return
      if (!previous.current) {
        const lost = pendingFor(result.database)
        if (lost) {
          intent.current = lost
          setPending(lost)
        }
      }
      accept(result)
    } catch (e) {
      if (id === epoch.current) setError(message(e))
    } finally {
      if (id === epoch.current) busy.current = false
    }
  }, [accept])

  useEffect(() => {
    void query()
    const timer = window.setInterval(() => void query(), 1200)
    return () => {
      clearInterval(timer)
      ++epoch.current
      busy.current = false
    }
  }, [query])

  async function submit(request: Pending) {
    const id = ++epoch.current
    busy.current = true
    setSending(true)
    setAck(null)
    decline('')
    setError('')
    intent.current = request
    setPending(request)
    try {
      sessionStorage.setItem(key(request.command.database), JSON.stringify(request))
      const result = await window.guanchao.researchCommand(request.command)
      if (id !== epoch.current) return
      if ('refusal' in result) {
        decline(result.refusal)
        intent.current = null
        setPending(null)
        sessionStorage.removeItem(key(request.command.database))
        busy.current = false
        setSending(false)
        void query()
        return
      }
      accept(result)
    } catch (e) {
      if (id === epoch.current) setError(message(e))
    } finally {
      if (id === epoch.current) {
        setSending(false)
        busy.current = false
      }
    }
  }

  function send(
    action: ResearchCommand['action'],
    params: Pick<ResearchCommand, 'options' | 'permission'> = {},
  ) {
    if (!data || intent.current || sending) return
    const command: ResearchCommand = {
      database: data.database,
      location: data.location,
      revision: data.plan.revision,
      operation: crypto.randomUUID(),
      action,
      ...params,
    }
    void submit({ command, sent: sentAt() })
  }
  function retry() {
    if (intent.current && !sending) void submit(intent.current)
  }
  function dismiss() {
    if (!intent.current || sending) return
    sessionStorage.removeItem(key(intent.current.command.database))
    intent.current = null
    setPending(null)
    void query()
  }
  return {
    data,
    refusal,
    error,
    pending,
    sending,
    ack,
    query,
    send,
    retry,
    dismiss,
    active: data ? isActive(data.plan) : false,
  }
}
