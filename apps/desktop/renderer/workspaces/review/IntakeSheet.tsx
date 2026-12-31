import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Layers } from 'lucide-react'
import { Sheet } from '@stock/ui'
import { ARCHIVE, OPEN, seconds } from '@stock/charts'
import type { Intake, IntakeNote, IntakeTask } from '@stock/contracts'
import { useDesktop } from '../../stores/session'
import { checkedIntake, forTopic, groups } from './intake'
import { Merged, Original } from './IntakeNote'
import { AuditSheet } from './AuditSheet'
import { TeamOpinions } from './TeamOpinions'
import './intake.css'

const placement = (time: string) => (100 * (seconds(time) - OPEN)) / (ARCHIVE - OPEN) + '%'

function Timeline({ task, notes, at }: { task: IntakeTask; notes: IntakeNote[]; at: string }) {
  return (
    <span aria-hidden className="origin-time">
      <span style={{ width: placement(at) }} />
      <i style={{ left: placement(task.at) }} />
      {notes.map(n => (
        <i key={n.key} style={{ left: placement(n.received) }} />
      ))}
    </span>
  )
}

interface Focus {
  initial?: string
  round?: string
}
function Ledger({ data, initial, round }: { data: Intake } & Focus) {
  const d = useDesktop()
  const { held, starts, incoming, additions, opened, morning, wakes } = groups(data)
  const [chosen, select] = useState(
    () =>
      data.notes.find(n => n.key === initial) ??
      incoming.at(-1) ??
      starts.find(n => n.company === d.item?.quote.name) ??
      starts.at(-1) ??
      data.notes.at(-1),
  )
  const [stack, expand] = useState<IntakeTask>()
  const [single, show] = useState(false)
  const [auditing, audit] = useState(false)
  const [comparing, compare] = useState(round)
  const opinion = useRef<HTMLButtonElement>(null)
  const defaultTopic =
    data.rounds.find(r => r.topic === chosen?.decision?.topic)?.topic ?? data.rounds.at(-1)?.topic
  const preview = useRef<HTMLElement>(null)
  const at = data.at
  const replay = (n: IntakeNote) => {
    d.jump(n.received, '线索', 'why', true, 'team-origin')
    d.open('intake', { intakeFocus: n.key })
  }
  const choose = (n: IntakeNote) => {
    select(n)
    const panel = preview.current
    if (!panel?.offsetWidth) show(true)
    else panel.scrollTop = 0
  }
  const taskFor = (n: IntakeNote) => data.tasks.find(t => t.key === n.decision?.topic)
  const info = chosen && (
    <Original key={chosen.key} row={chosen} task={taskFor(chosen)} at={at} replay={replay} />
  )
  const loose = (n: IntakeNote) => (
    <button
      key={n.key}
      data-note={n.key}
      aria-pressed={n.key === chosen?.key}
      className="origin-point"
      onClick={() => choose(n)}
    >
      <b>{n.company}</b>
      <span>{n.received}</span>
    </button>
  )
  return (
    <>
      <div className="origin-ledger">
        <header>
          <div className="origin-count">
            <h3>{data.notes.length} 条线索</h3>
            <span>
              新立题 <b>{starts.length}</b>
            </span>
            <span>
              并入 <b>{additions.length}</b>
            </span>
            <span>
              暂放 <b>{held.length}</b>
            </span>
            {!!incoming.length && (
              <span>
                尚未分派 <b>{incoming.length}</b>
              </span>
            )}
          </div>
          <div className="origin-count">
            <h3>{data.tasks.length} 件工作</h3>
            <span>
              早上排好 <b>{morning.length}</b>
            </span>
            <span>
              新立 <b>{opened.length}</b>
            </span>
            <span>
              唤醒旧题 <b>{wakes.length}</b>
            </span>
          </div>
          {defaultTopic && (
            <button ref={opinion} className="button" onClick={() => compare(defaultTopic)}>
              四队独立意见
              <ChevronRight size={13} aria-hidden />
            </button>
          )}
          {data.audit && (
            <button className="button" onClick={() => audit(true)}>
              暂放抽查
              <ChevronRight size={13} aria-hidden />
            </button>
          )}
        </header>
        <div className="origin-columns">
          <section aria-label="课题与来源" className="origin-index">
            {!!incoming.length && (
              <div className="origin-loose waiting">
                <h4>尚未分派</h4>
                {incoming.map(loose)}
              </div>
            )}
            <div className="origin-ruler" aria-hidden>
              <span>课题</span>
              <span>排期</span>
              <div>
                <span>09:30</span>
                <span>13:00</span>
                <span>17:20</span>
              </div>
              <span>后续线索</span>
            </div>
            {[...opened, ...wakes, ...morning].map(t => {
              const original = data.notes.find(n => n.key === t.trigger)
              const joined = forTopic(data.notes, t)
              const title = (
                <>
                  <b>{t.company}</b>
                  <span>{t.kind === 'morning' ? '早上' : t.kind === 'wake' ? '唤醒' : '新立'}</span>
                  <Timeline task={t} notes={joined} at={at} />
                </>
              )
              return (
                <div key={t.key} className="origin-topic" data-topic={t.key}>
                  {original ? (
                    <button
                      data-note={original.key}
                      className="origin-point"
                      aria-pressed={original.key === chosen?.key}
                      aria-label={t.company + '，' + t.question + '，' + original.received + ' 收到'}
                      onClick={() => choose(original)}
                    >
                      {title}
                    </button>
                  ) : (
                    <div className="origin-morning" title={t.question}>
                      {title}
                    </div>
                  )}
                  {joined.length ? (
                    <button
                      className="origin-joint"
                      aria-label={t.company + '，并入 ' + joined.length + ' 条'}
                      onClick={() => expand(t)}
                    >
                      并入 {joined.length} 条<ChevronRight size={13} aria-hidden />
                    </button>
                  ) : (
                    <span className="origin-blank">—</span>
                  )}
                </div>
              )
            })}
            {!!held.length && (
              <div className="origin-loose">
                <h4>暂放 {held.length} 条</h4>
                {held.map(loose)}
              </div>
            )}
          </section>
          <aside className="origin-preview" ref={preview} aria-label="当前线索">
            {info ?? <p>截至此时尚未收到新线索。</p>}
          </aside>
        </div>
      </div>
      {auditing && data.audit && <AuditSheet audit={data.audit} close={() => audit(false)} />}
      {comparing && (
        <TeamOpinions
          data={data}
          initial={comparing}
          close={() => {
            compare(undefined)
            requestAnimationFrame(() => {
              const button = opinion.current
              if (
                button &&
                document.activeElement ===
                  button.closest('dialog')?.querySelector('.sheet-header button')
              )
                button.focus()
            })
          }}
          replay={(topic, time) => {
            d.jump(time, '四队独立意见', 'why', true, 'team-origin')
            d.open('intake', {
              intakeFocus: data.tasks.find(t => t.key === topic)?.trigger ?? undefined,
              intakeRound: topic,
            })
          }}
        />
      )}
      {stack && (
        <Merged
          task={stack}
          notes={forTopic(data.notes, stack)}
          at={at}
          close={() => expand(undefined)}
          replay={replay}
        />
      )}
      {single && (
        <Sheet title="原文与去向" className="lead-record" onClose={() => show(false)}>
          {info}
        </Sheet>
      )}
    </>
  )
}

export default function IntakeSheet({ initial, round }: Focus) {
  const d = useDesktop()
  const at = d.view.at
  const [data, setData] = useState<Intake>()
  const [attempt, retry] = useState(0)
  const [error, fail] = useState(false)
  useEffect(() => {
    let active = true
    fail(false)
    void window.guanchao
      .intake(at)
      .then(response => {
        if (active) setData(checkedIntake(response, at))
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [at, attempt])
  return (
    <Sheet title="线索从哪里来" className="origin-sheet" onClose={d.close}>
      <div className="origin-caption">
        <Layers size={14} aria-hidden />
        演示档案　2026 年 12 月 29 日　{at} 上海时间
      </div>
      {error ? (
        <div role="alert">
          <p>未能核对该时刻的演示档案。请检查后台版本和连接。</p>
          <button className="button" onClick={() => retry(x => x + 1)}>
            重新读取
          </button>
        </div>
      ) : data?.at === at ? (
        <Ledger data={data} initial={initial} round={round} />
      ) : (
        <p role="status">正在核对已收到的线索…</p>
      )}
    </Sheet>
  )
}
