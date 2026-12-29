import WebSocket from 'ws'
import type { Frame, Snapshot, StreamMessage, StreamStatus } from '@stock/contracts'
import type { Authority } from './backend'
import { sequenceAction, timeOf, type Subscription } from './protocol'

export function subscribe(
  server: Authority,
  { from, library }: Subscription,
  send: (item: StreamMessage) => void,
) {
  let socket: WebSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let attempts = 0
  let ended = false
  let session = ''
  let refresh = false
  const position = { ...from }
  const state = (status: StreamStatus) => send({ type: 'status', status })

  function recover() {
    if (ended || retry) return
    state('offline')
    retry = setTimeout(
      () => {
        retry = undefined
        void dial()
      },
      Math.min(5000, 350 * 2 ** Math.min(4, attempts++)),
    )
  }

  async function dial() {
    if (ended) return
    state('recovering')
    try {
      const active = await server.ensure(true)
      if (ended) return
      if (active.health.dataset !== position.dataset || timeOf(position.sequence) !== position.at) {
        state('done')
        return
      }
      if (refresh || (session && session !== active.health.instance)) {
        const base = (await server.send('snapshot?at=' + encodeURIComponent(position.at))) as Snapshot
        if (ended) return
        if (
          base.at !== position.at ||
          base.dataset !== position.dataset ||
          base.sequence !== position.sequence
        ) {
          state('done')
          return
        }
        // The immutable dataset and exact offset identify the same frame across restarts.
        refresh = false
      }
      session = active.health.instance
      const url = new URL('/v1/stream', active.origin)
      url.protocol = active.location === 'local' ? 'ws:' : 'wss:'
      url.search = new URLSearchParams({
        dataset: position.dataset,
        after: String(position.sequence),
        library,
        session,
      }).toString()
      const channel = new WebSocket(url, {
        headers: { Authorization: 'Bearer ' + active.token },
        followRedirects: false,
        perMessageDeflate: false,
        maxPayload: 1024 * 1024,
        handshakeTimeout: 6000,
      })
      socket = channel
      const pulse = () => {
        clearTimeout(watchdog)
        watchdog = setTimeout(() => channel.terminate(), 6500)
      }
      channel.on('open', () => {
        if (ended) return
        state('online')
        pulse()
      })
      channel.on('message', raw => {
        if (ended || channel !== socket || channel.readyState !== WebSocket.OPEN) return
        try {
          const frame = JSON.parse(raw.toString()) as Frame
          const { delta } = frame
          const action = sequenceAction(position, delta)
          if (action === 'duplicate') return
          if (
            action !== 'apply' ||
            timeOf(delta.sequence) !== delta.at ||
            !Array.isArray(delta.quotes) ||
            !Array.isArray(delta.indices) ||
            !Array.isArray(frame.notices)
          ) {
            refresh = action === 'reset' || attempts > 0
            channel.terminate()
            return
          }
          position.sequence = delta.sequence
          position.at = delta.at
          pulse()
          attempts = 0
          send({ type: 'data', frame })
        } catch {
          refresh = true
          channel.terminate()
        }
      })
      channel.on('error', () => channel.terminate())
      channel.on('close', code => {
        if (ended || socket !== channel) return
        clearTimeout(watchdog)
        if (code === 1000 && position.at === '17:20:00') {
          ended = true
          state('done')
          return
        }
        if (code === 4409) refresh = true
        recover()
      })
    } catch {
      recover()
    }
  }

  void dial()
  return () => {
    ended = true
    clearTimeout(retry)
    clearTimeout(watchdog)
    socket?.terminate()
  }
}
