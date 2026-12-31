import { lazy, Suspense, useId, useState } from 'react'
import { BellRing, Cloud, FlaskConical, ShieldCheck, UsersRound } from 'lucide-react'
import { Sheet } from '@stock/ui'
import { pilotPages, type PilotPage } from './navigation'
import './shell.css'

// The chart and quote flows do not load the rehearsal views or read their state.
const Workspace = lazy(() =>
  import('./Workspace').catch(() => ({
    default: () => (
      <p className="pilot-empty" role="alert">
        未能打开演练界面。请关闭后重开，或检查本机应用是否完整。
      </p>
    ),
  })),
)
const icons = { study: FlaskConical, teams: UsersRound, cloud: Cloud, follow: BellRing }

export function PilotSheet({ initial = 'study', close }: { initial?: PilotPage; close: () => void }) {
  const [page, select] = useState(initial)
  const id = useId()
  return (
    <Sheet title="投研演练" className="pilot-shell" onClose={close}>
      <span className="pilot-boundary">
        <ShieldCheck size={15} />
        合成样例 · 不外发、不扣费
      </span>
      <nav className="pilot-tabs" role="tablist" aria-label="投研演练分区">
        {pilotPages.map(([name, label], i) => {
          const Icon = icons[name]
          return (
            <button
              type="button"
              key={name}
              id={id + name}
              role="tab"
              aria-selected={name === page}
              aria-controls={id}
              data-first={name === page ? '' : undefined}
              tabIndex={name === page ? 0 : -1}
              onClick={() => select(name)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return
                const next = {
                  ArrowRight: (i + 1) % pilotPages.length,
                  ArrowLeft: (i + pilotPages.length - 1) % pilotPages.length,
                  Home: 0,
                  End: pilotPages.length - 1,
                }[event.key]
                if (next === undefined) return
                event.preventDefault()
                const target = pilotPages[next]![0]
                select(target)
                document.getElementById(id + target)?.focus({ preventScroll: true })
              }}
            >
              <Icon size={16} strokeWidth={1.8} aria-hidden />
              {label}
            </button>
          )
        })}
      </nav>
      <div className="pilot-panel" role="tabpanel" aria-labelledby={id + page} id={id}>
        <Suspense
          fallback={
            <div className="pilot-empty" role="status">
              正在打开投研演练…
            </div>
          }
        >
          <Workspace
            page={page}
            navigate={target => {
              select(target)
              requestAnimationFrame(() =>
                document.getElementById(id + target)?.focus({ preventScroll: true }),
              )
            }}
          />
        </Suspense>
      </div>
    </Sheet>
  )
}
