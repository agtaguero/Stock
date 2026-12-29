import type { Client, DesktopBridge } from '@stock/contracts'

declare global {
  interface Window {
    guanchao: DesktopBridge
  }
}

export const api: Client = {
  snapshot: at => window.guanchao.snapshot(at),
  detail: (symbol, at, period) => window.guanchao.detail(symbol, at, period),
  preferences: library => window.guanchao.preferences(library),
  save: (library, prefs) => window.guanchao.save(library, prefs),
  stream: ({ dataset, sequence, at }, onDelta, report, library = 'demo', focus) =>
    window.guanchao.stream({ dataset, sequence, at, focus }, library, event => {
      if (event.type === 'status') return report(event.status)
      onDelta(event.frame.delta, event.frame.focus ?? [])
      for (const notice of event.frame.notices) {
        window.dispatchEvent(new CustomEvent('stock:alert', { detail: notice }))
      }
    }),
  publish: cursor => window.guanchao.publish(cursor),
  onCursor: fn => window.guanchao.onCursor(fn),
  newWindow: (cursor, mode) => window.guanchao.newWindow(cursor, mode),
  initialWindow: () => window.guanchao.initialWindow(),
}
