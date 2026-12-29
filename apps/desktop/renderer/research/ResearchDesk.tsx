import { useEffect, useRef, useState } from 'react'
import {
  ChevronRight,
  CircleAlert,
  FileCheck,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
} from 'lucide-react'
import type { ResearchOptions } from '@stock/contracts'
import { IconButton, MoonMark, Segmented, Sheet } from '@stock/ui'
import {
  actions,
  areas,
  clock,
  dateTime,
  optionsOf,
  permissions,
  phases,
  type Area,
  type Permission,
} from './model'
import { Plan } from './Plan'
import { Queue } from './Records'
import { Archive } from './Archive'
import { useResearch } from './useResearch'
import './research.css'

type Confirm = { action: 'stop' | 'revoke'; permission?: Permission; revision: number }

export function ResearchDesk({ close }: { close: () => void }) {
  const { data, refusal, error, pending, sending, ack, query, send, retry, dismiss, active } =
    useResearch()
  const [history, browse] = useState<{ current: number; id: number } | null>(null)
  const [section, choose] = useState<Area | null>(null)
  const [edit, change] = useState<{ options: ResearchOptions; revision: number } | null>(null)
  const [confirm, ask] = useState<Confirm | null>(null)
  const seen = useRef('')
  const area = section ?? (active ? 'queue' : data?.plan.phase === 'completed' ? 'reports' : 'plan')
  const anchor = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!ack || seen.current === ack.receipt.operation) return
    seen.current = ack.receipt.operation
    const { action, revision } = ack.receipt
    if (data && revision === data.plan.revision) {
      if (action === 'start' || action === 'reconcile') {
        browse(null)
        choose('queue')
      }
      if (action === 'save' || action === 'start' || action === 'revoke') change(null)
      ask(null)
    }
  }, [ack, data])
  useEffect(() => {
    const body = anchor.current?.closest('.sheet-body')
    if (body) body.scrollTop = 0
  }, [area])

  if (!data)
    return (
      <Sheet title="研究后台" className="research-desk" onClose={close}>
        <div className="rs-empty" role="status">
          {error ? (
            <>
              <strong>尚未取得研究状态</strong>
              <p>{error}。请核对后台连接与 P1 版本。</p>
              <button className="button" onClick={() => void query()}>
                查一次状态
              </button>
            </>
          ) : (
            '正在核对计划与授权…'
          )}
        </div>
      </Sheet>
    )

  const p = data.plan
  const old = area !== 'plan' && area !== 'queue' && history?.current === p.id ? history.id : null
  function viewPlan(id: number | null) {
    ask(null)
    browse(id === null ? null : { current: p.id, id })
  }
  const draft = edit?.revision === p.revision ? edit.options : optionsOf(p)
  const review = confirm?.revision === p.revision ? confirm : null
  const isPending = !!pending || sending
  const pendingReceipt = !!data.balance.unresolved
  const showReport = !!p.jobs.find(j => j.report)
  const mayStart = draft.permissions.research && draft.recipient === 'fixture'
  const expiredRetry = p.retryAt && p.retryAt <= data.confirmed
  const waiting = p.phase === 'running' && p.jobs.some(job => job.stage === 'unknown')
  const warning =
    error ||
    isPending ||
    pendingReceipt ||
    refusal ||
    p.jobs.some(job => job.stage === 'rejected' || job.stage === 'blocked')
  const hint = error
    ? '连接或操作待核，以下为最后确认状态。'
    : expiredRetry
      ? '已过计划重试时间，结果待后台确认。'
      : p.reason
  const selectedName = permissions.find(([name]) => name === review?.permission)?.[1]

  const footer = (
    <div className="rs-footer">
      {old !== null && !pending ? (
        <>
          <div className="rs-summary" role="status">
            <span>查看历史计划 #{old} · 只读</span>
            <small>
              当前计划 #{p.id} · {waiting ? '回执待核' : phases[p.phase]}
            </small>
          </div>
          <button className="button primary" onClick={() => viewPlan(null)}>
            返回当前计划
          </button>
        </>
      ) : review && !pending ? (
        <div className="rs-question" role="alert">
          <div>
            <strong>
              {review.action === 'stop'
                ? '停止整个计划？'
                : '撤回' + (selectedName ?? '全部授权') + '？'}
            </strong>
            <p>
              {review.action === 'stop' ? '保留授权选项和已封存报告。' : '原计划随即结束。'}
              排队任务取消，迟到回执只核账。
              <small>
                计划 #{p.id} · 截至 {dateTime(data.confirmed)}（上海时间）
              </small>
            </p>
          </div>
          <button className="button" onClick={() => ask(null)}>
            取消
          </button>
          <button
            className="button primary"
            onClick={() =>
              send(review.action, review.permission ? { permission: review.permission } : {})
            }
          >
            {review.action === 'stop' ? '确认停止' : '确认撤回'}
          </button>
        </div>
      ) : pending ? (
        <div className="rs-pending">
          <div role="status">
            <strong>
              {actions[pending.command.action]} · {pending.sent} 发出，等待后台确认
            </strong>
            <p>操作号 {pending.command.operation.slice(0, 8)} · 未收到回执前，计划可能仍在运行。</p>
          </div>
          {!sending && (
            <>
              <button
                className="link"
                onClick={() => {
                  ask(null)
                  dismiss()
                }}
              >
                不再重试
              </button>
              <button className="button" onClick={() => void query()}>
                查一次状态
              </button>
              <button className="button primary" onClick={retry}>
                原号重试
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="rs-summary">
            {ack ? (
              <span role="status">
                {actions[ack.receipt.action]} · {ack.sent} 发出 · {dateTime(ack.receipt.confirmed)}{' '}
                后台确认
              </span>
            ) : (
              <span>外发 0 次 · 真实支出 ¥0.00</span>
            )}
            {ack && (
              <small>
                操作号 {ack.receipt.operation.slice(0, 8)}
                {ack.receipt.received && ' · ' + clock(ack.receipt.received) + ' 收到'} ·{' '}
                {ack.receipt.revision === p.revision ? '上海时间' : '历史回执'}
              </small>
            )}
          </div>
          <div className="rs-actions">
            {pendingReceipt && (
              <button className="button" onClick={() => send('reconcile')}>
                <FileCheck size={14} />
                核对回执
              </button>
            )}
            {(active || Object.values(p.options.permissions).some(Boolean)) && (
              <button
                className="link rs-warn"
                onClick={() => ask({ action: 'revoke', revision: p.revision })}
              >
                撤回授权
              </button>
            )}
            {active ? (
              <>
                <button className="button" onClick={() => ask({ action: 'stop', revision: p.revision })}>
                  <Square size={12} />
                  停止计划
                </button>
                {p.phase === 'paused' ? (
                  <button className="button primary" onClick={() => send('resume')}>
                    <Play size={14} />
                    继续 A 队
                  </button>
                ) : (
                  <button className="button primary" onClick={() => send('pause')}>
                    <Pause size={14} />
                    暂停 A 队
                  </button>
                )}
              </>
            ) : area === 'plan' ? (
              <>
                <button className="button" onClick={() => send('save', { options: draft })}>
                  只保存
                </button>
                <button
                  className="button primary"
                  disabled={!mayStart}
                  onClick={() => send('start', { options: draft })}
                >
                  <Play size={14} />
                  启动演练
                </button>
              </>
            ) : (
              <button className="button primary" onClick={() => choose('plan')}>
                设置计划 <ChevronRight size={14} />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )

  return (
    <Sheet title="研究后台" className="research-desk" onClose={close} actions={footer}>
      <header ref={anchor} className="rs-head">
        <div className="rs-title">
          <MoonMark size={34} />
          <div>
            <strong>A 队 · 财报复核</strong>
            <span>
              {data.location === 'local' ? '本机' : '独立 Linux'} · 离线演练 #{p.id} · 独立于看盘时钟
            </span>
          </div>
        </div>
        <div className="rs-online">
          <div>
            <strong data-phase={p.phase} data-wait={!!warning}>
              {error || isPending ? '待确认 · ' : ''}
              {waiting ? '回执待核' : phases[p.phase]}
            </strong>
            <span>{clock(data.confirmed)} 最后确认</span>
          </div>
          <IconButton label="查一次状态" disabled={isPending} onClick={() => void query()}>
            <RefreshCw size={16} />
          </IconButton>
        </div>
      </header>
      <div className="rs-notice" data-warning={!!warning} role="status">
        {warning ? <CircleAlert size={15} /> : <ShieldCheck size={15} />}
        <span>
          {old !== null && '当前计划 #' + p.id + ' · '}
          {hint}
        </span>
        {showReport && area !== 'reports' && (
          <button
            className="link"
            onClick={() => {
              viewPlan(null)
              choose('reports')
            }}
          >
            看报告 <ChevronRight size={13} />
          </button>
        )}
      </div>
      {refusal && (
        <p className="rs-advice" role="alert">
          后台已拒绝此次操作。{refusal}。
        </p>
      )}
      {error && (
        <p className="rs-advice" role="alert">
          {error}。断联时不能保证已停止。
          {data.location === 'server'
            ? '可在独立服务器终端中断服务，恢复后先核对状态。'
            : '可退出观潮中断本机服务，重开后先核对状态。'}
        </p>
      )}
      <Segmented
        label="研究后台分区"
        className="rs-tabs"
        value={area}
        options={areas}
        onChange={name => {
          choose(name)
          if (name === 'plan' || name === 'queue') browse(null)
          ask(null)
        }}
      />
      <div className="rs-content" key={area}>
        {area === 'plan' && (
          <Plan
            data={data}
            options={draft}
            locked={active || isPending}
            change={options => change({ options, revision: p.revision })}
            revoke={
              isPending
                ? undefined
                : permission => ask({ action: 'revoke', permission, revision: p.revision })
            }
          />
        )}
        {area === 'queue' && <Queue data={data} show={choose} />}
        {area !== 'plan' && area !== 'queue' && (
          <Archive area={area} data={data} plan={old} choose={viewPlan} disabled={isPending} />
        )}
      </div>
    </Sheet>
  )
}
