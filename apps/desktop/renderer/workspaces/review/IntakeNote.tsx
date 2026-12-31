import { useState, type KeyboardEvent } from 'react'
import { Check, History } from 'lucide-react'
import { Sheet } from '@stock/ui'
import type { IntakeNote, IntakeTask } from '@stock/contracts'
import { labels } from './intake'

export interface Reading {
  row: IntakeNote
  task?: IntakeTask
  replay: (n: IntakeNote) => void
  at: string
}

export function Original({ row, task, replay, at }: Reading) {
  const choice = row.decision
  const checks = choice?.checks
  const status = labels[choice?.action ?? 'pending']
  return (
    <article className="lead-document" data-lead={row.key} aria-label={row.company + ' · 原始线索'}>
      <header>
        <span>
          {status}
          {task?.kind === 'wake' && task.trigger === row.key ? ' · 唤醒旧题' : ''}
        </span>
        <span>
          {row.key}　{row.received}
        </span>
      </header>
      <h3>
        {row.company}
        {task && '，' + task.question + '？'}
      </h3>
      <div className="lead-source">
        <strong>{row.source}</strong>
        <p>{row.original}</p>
        <span>
          发生 {row.happened}　收到 {row.received}
        </span>
      </div>
      {choice ? (
        <>
          <div className="lead-judgment">
            <span>
              {choice.at}　{choice.judge}
            </span>
            <p>{choice.reason}</p>
          </div>
          {checks && (
            <>
              <strong>立题前的四项检查</strong>
              <ul>
                {(
                  [
                    ['来源能核对', checks.sources],
                    ['没有重复', checks.distinct],
                    ['可以验证', checks.test],
                    ['值得投入', checks.resources],
                  ] as const
                ).map(([title, text]) => (
                  <li key={title}>
                    <Check size={15} aria-hidden />
                    <strong>{title}</strong>
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {task?.previous && (
            <div className="lead-judgment">
              <strong>原判断仍封存</strong>
              <p>{task.previous}</p>
            </div>
          )}
          <div className="lead-follow">
            <strong>{choice.owner}跟踪</strong>
            <p>{choice.nextStep}</p>
            <span>
              {choice.expires}　
              {choice.estimateFen
                ? '预估 ' + (choice.estimateFen / 100).toFixed(2) + ' 元'
                : '未新增费用'}
            </span>
          </div>
        </>
      ) : (
        <p>提醒刚送到总监，尚未分派。没有研究费用。</p>
      )}
      {at !== row.received && (
        <button className="button primary" onClick={() => replay(row)}>
          <History size={14} aria-hidden />
          回到收到它的那一刻
        </button>
      )}
    </article>
  )
}

type MergedProps = Omit<Reading, 'row' | 'task'> & {
  task: IntakeTask
  notes: IntakeNote[]
  close: () => void
}

function move(event: KeyboardEvent<HTMLButtonElement>, i: number, length: number) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const offsets: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowDown: 1,
    ArrowUp: -1,
    Home: -i,
    End: length - 1 - i,
  }
  const offset = offsets[event.key]
  if (offset === undefined) return
  event.preventDefault()
  const entries = event.currentTarget.parentElement!.querySelectorAll('button')
  entries[Math.min(length - 1, Math.max(i + offset, 0))]?.focus()
}

export function Merged({ close, task, notes, at, replay }: MergedProps) {
  const [opened, setOpened] = useState<IntakeNote>()
  const [selected, setSelected] = useState(notes[0].key)
  return (
    <>
      <Sheet
        title={task.company + ' · 并入 ' + notes.length + ' 条'}
        className="lead-stack"
        onClose={close}
      >
        <p className="muted">按收到时间排列。用 ← → 逐条移动，按回车查看原文与去向。</p>
        <div className="lead-increments" role="group" aria-label="并入的原始线索">
          {notes.map((row, i) => (
            <button
              key={row.key}
              data-first={i === 0 ? '' : undefined}
              data-merge={row.key}
              aria-pressed={row.key === selected}
              onFocus={() => setSelected(row.key)}
              onKeyDown={e => move(e, i, notes.length)}
              onClick={() => setOpened(row)}
            >
              <time>{row.received}</time>
              <b>{row.source}</b>
              <span>{row.original}</span>
            </button>
          ))}
        </div>
      </Sheet>
      {opened && (
        <Sheet title="原文与去向" className="lead-record" onClose={() => setOpened(undefined)}>
          <Original row={opened} task={task} at={at} replay={replay} />
        </Sheet>
      )}
    </>
  )
}
