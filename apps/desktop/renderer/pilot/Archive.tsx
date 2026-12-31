import { useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { PilotArchive, PilotCommand, PilotEntry, PilotStatus } from '@stock/contracts'
import { Sheet } from '@stock/ui'
import { checkCopy, checkHistorical } from './commands'
import { recordedAt } from './formatting'
import './archive.css'

const labels: Record<PilotCommand['action'] | 'restore', string> = {
  run: '通道测试',
  subscribe: '订阅',
  unsubscribe: '取消订阅',
  retain: '保留退出提醒',
  forget: '取消保留',
  start: '分步演练',
  play: '一键回放',
  accept: '模拟受理',
  confirm: '确认送达',
  fail: '模拟失败',
  unknown: '标记未知',
  retry: '重试投递',
  settle: '成交与撤单',
  expire: '模拟过期',
  correct: '更正记录',
  stop_all: '全部停用',
  restore: '恢复备份',
}

export function actionLabel(action: string) {
  return Object.hasOwn(labels, action) ? labels[action as keyof typeof labels] : '本机操作'
}

export type Historical = { data: PilotStatus; entry: PilotEntry }

type Props = {
  database: string
  scope: string
  show: (result: Historical) => void
  close: () => void
}

export function Archive({ database, scope, show, close }: Props) {
  const [pages, setPages] = useState<number[]>([])
  const [result, setResult] = useState<PilotArchive | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, warn] = useState('')
  const live = useRef(false)
  const list = useRef<HTMLOListElement>(null)

  useEffect(() => {
    live.current = true
    let current = true
    setBusy(true)
    warn('')
    void window.guanchao
      .pilotArchive(pages.at(-1))
      .then(archive => {
        if (!current) return
        checkCopy({ database, scope }, archive)
        setResult(archive)
        requestAnimationFrame(() => {
          if (!current) return
          const first = list.current?.querySelector('button')
          first?.focus({ preventScroll: true })
          first?.closest('.sheet-body')?.scrollTo(0, 0)
        })
      })
      .catch(cause => {
        if (current) warn(cause instanceof Error ? cause.message : '操作记录暂时不可用。')
      })
      .finally(() => {
        if (current) setBusy(false)
      })
    return () => {
      current = false
      live.current = false
    }
  }, [database, scope, pages])

  const open = async (entry: PilotEntry) => {
    if (busy) return
    setBusy(true)
    warn('')
    try {
      const data = await window.guanchao.pilotAt(entry.revision)
      checkHistorical({ database, scope }, entry.revision, data)
      if (live.current) show({ entry, data })
    } catch (cause) {
      if (live.current) warn(cause instanceof Error ? cause.message : '未能核对这条记录。')
    } finally {
      if (live.current) setBusy(false)
    }
  }

  const before = result?.before
  return (
    <Sheet
      title="操作记录"
      className="pilot-archive"
      onClose={close}
      actions={
        <>
          {error ? (
            <>
              <span role="alert" className="pilot-note">
                {error}
              </span>
              <button type="button" className="button" onClick={() => setPages([])}>
                重新读取记录
              </button>
            </>
          ) : (
            <>
              <span role="status">{busy ? '正在核对记录…' : '第 ' + (pages.length + 1) + ' 页'}</span>
              <button
                type="button"
                className="button"
                disabled={busy || !pages.length}
                onClick={() => setPages(pages.slice(0, -1))}
              >
                较新记录
              </button>
              <button
                type="button"
                className="button"
                disabled={busy || before == null}
                onClick={() => {
                  if (before != null) setPages([...pages, before])
                }}
              >
                较早记录
              </button>
            </>
          )}
        </>
      }
    >
      <p className="pilot-hint">选择一条操作，查看当时的演练结果。按操作时间倒序排列，均为上海时间。</p>
      {result && !result.entries.length && (
        <p className="pilot-empty">暂无操作记录。运行通道测试或设置测试订阅后，可在这里查看。</p>
      )}
      <ol ref={list} aria-label="演练操作记录" aria-busy={busy}>
        {result?.entries.map(entry => (
          <li key={entry.revision}>
            <button type="button" aria-disabled={busy} onClick={() => void open(entry)}>
              <span>
                <b>
                  记录 {entry.revision} · {actionLabel(entry.action)}
                </b>
                {entry.run > 0 && entry.action !== 'run' && <small>第 {entry.run} 轮</small>}
                <time dateTime={entry.recordedUtc}>{recordedAt(entry.recordedUtc)}</time>
              </span>
              <small>{entry.message}</small>
              <ChevronRight size={15} aria-hidden />
            </button>
          </li>
        ))}
      </ol>
    </Sheet>
  )
}
