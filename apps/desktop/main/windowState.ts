import type { WebContents } from 'electron'
import type { StartWindow } from '@stock/contracts'
import { messages } from './protocol'

export function sameWindowState(a: StartWindow, b: StartWindow) {
  return (
    !!a &&
    !!b &&
    a.mode === b.mode &&
    a.cursor.symbol === b.cursor.symbol &&
    a.cursor.at === b.cursor.at &&
    a.cursor.library === b.cursor.library &&
    a.cursor.replay === b.cursor.replay
  )
}

// Request the displayed selection on demand. Avoid publishing per-tick state
// from secondary windows, especially while the primary is playing a session.
export class WindowStateRequests {
  private next = 0
  private readonly pending = new Map<
    WebContents,
    {
      id: number
      done: (result: StartWindow) => void
      reply: Promise<StartWindow>
    }
  >()

  read(sender: WebContents): Promise<StartWindow> {
    if (sender.isDestroyed()) return Promise.resolve(null)
    const previous = this.pending.get(sender)
    if (previous) return previous.reply
    const id = ++this.next
    let resolve!: (result: StartWindow) => void
    const reply = new Promise<StartWindow>(accept => {
      resolve = accept
    })
    const done = (result: StartWindow) => {
      clearTimeout(timer)
      this.pending.delete(sender)
      resolve(result)
    }
    const timer = setTimeout(() => done(null), 2500)
    this.pending.set(sender, { id, done, reply })
    try {
      sender.send('stock:read-window', id)
    } catch {
      done(null)
    }
    return reply
  }

  receive(sender: WebContents, id: unknown, data: unknown) {
    const request = this.pending.get(sender)
    if (!request || request.id !== id) return
    const parsed = messages.window.safeParse(data)
    request.done(parsed.success && parsed.data.cursor.symbol ? parsed.data : null)
  }

  cancel(sender: WebContents) {
    this.pending.get(sender)?.done(null)
  }
}
