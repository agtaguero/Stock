import { lazy, Suspense, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ArrowDown, Play, StepForward } from 'lucide-react'
import type { PilotStatus } from '@stock/contracts'
import { Segmented } from '@stock/ui'
import { count, price } from './formatting'
import { Delays, Receipts, Timeline } from './Inbox'
import { Mailbox } from './Mailbox'
import { Subscription } from './Subscription'
import type { Dispatch } from './usePilot'
import './following.css'

const WatchReview = lazy(() =>
  import('./WatchReview').catch(() => ({
    default: () => (
      <p role="alert" className="pilot-empty">
        保留提醒样例未能载入，请检查本机应用是否完整。
      </p>
    ),
  })),
)

const DigestReview = lazy(() =>
  import('./DigestReview').catch(() => ({
    default: () => (
      <p role="alert" className="pilot-empty">
        报告样例未能载入，请检查安装包。
      </p>
    ),
  })),
)

const BackgroundReview = lazy(() =>
  import('./BackgroundReview').catch(() => ({
    default: () => (
      <p role="alert" className="pilot-empty">
        关窗与重连样例未能载入，请检查安装包。
      </p>
    ),
  })),
)

const phases = {
  idle: '尚未开始',
  active: '分步演练中',
  cancelled: '已撤单',
  expired: '已过期',
  corrected: '已更正',
}
const actions = {
  start: '分步演练',
  play: '一键回放',
  settle: '模拟成交并撤销余量',
  expire: '模拟过期',
  correct: '更正记录',
} as const
const pages = [
  ['timeline', '事件与回执'],
  ['delay', '延迟对照'],
] as const
const livePages = [...pages, ['mail', '消息预览']] as const

type Props = Pick<PilotStatus, 'follow' | 'mailboxes'> & { dispatch: Dispatch }

function Playback({
  follow,
  mailboxes,
  dispatch,
  result,
}: Props & { result: RefObject<HTMLDivElement | null> }) {
  const latest = follow.timeline.at(-1)
  const order = follow.timeline.findLast(event => event.kind === 'order')
  const [section, select] = useState<'timeline' | 'delay' | 'mail'>('timeline')
  const inspect = useRef(false)
  useLayoutEffect(() => {
    if (section !== 'timeline' || !inspect.current) return
    inspect.current = false
    const item = result.current
      ?.closest('.pilot-playback')
      ?.querySelector<HTMLDetailsElement>('.pilot-events > li:last-child details')
    if (item) {
      item.open = true
      item.querySelector('summary')?.focus({ preventScroll: true })
      item.scrollIntoView({ block: 'center' })
    }
  }, [section, result])
  const controls = follow.actions.filter(action => action !== 'stop_all')
  const advance = (action: (typeof controls)[number], trigger: HTMLButtonElement) => {
    dispatch.send({ action }, () => {
      if (!result.current) return
      select(
        action === 'play' ? 'delay' : action !== 'start' && section === 'mail' ? 'mail' : 'timeline',
      )
      if (!trigger.isConnected && document.activeElement === document.body) result.current.focus()
    })
  }
  return (
    <section className="pilot-playback" aria-label="B 队通知演练">
      <div className="pilot-playhead" ref={result} tabIndex={-1} role="group" aria-label="委托状态">
        <div>
          <h4>B 队 · {follow.strategy}</h4>
          <span>
            {follow.symbol} · 模拟买入 {count(follow.shares)} 股 · 限价 {price(follow.limitFen)} 元
          </span>
        </div>
        <b>
          {follow.run > 0 && '第 ' + follow.run + ' 轮 · '}
          {phases[follow.phase]}
        </b>
      </div>
      <p className="pilot-hint">
        有效时段 {follow.activeAt} 至 {follow.stopAt}（上海时间）
      </p>
      <details className="pilot-basis">
        <summary>委托依据与风险</summary>
        <p>{follow.basis}</p>
        <p>{follow.risk}</p>
      </details>
      {latest && (
        <div className="pilot-fill" data-testid="pilot-fill">
          <div>
            累计成交（股）<b>{count(latest.filledShares)}</b>
          </div>
          <div>
            已撤或失效（股）<b>{count(latest.cancelledShares)}</b>
          </div>
          <div>
            剩余（股）<b>{count(latest.remainingShares)}</b>
          </div>
          <div>
            均价（元）<b>{price(latest.averageFen)}</b>
          </div>
        </div>
      )}
      {follow.phase === 'active' && order && <Receipts event={order} dispatch={dispatch} />}
      {!!controls.length && (
        <div className="pilot-controls" role="group" aria-label="演练步骤">
          {controls.map(action => (
            <button
              key={action}
              type="button"
              className={action === 'play' || action === 'settle' ? 'button primary' : 'button'}
              aria-disabled={dispatch.disabled}
              onClick={event => advance(action, event.currentTarget)}
            >
              {action === 'play' && <Play size={13} aria-hidden />}
              {action === 'start' && <StepForward size={14} aria-hidden />}
              {actions[action]}
            </button>
          ))}
        </div>
      )}
      {!latest && dispatch.readOnly ? (
        <p className="pilot-empty">这条记录中尚无模拟委托。</p>
      ) : !latest ? (
        <section className="pilot-preview">
          <h4>测试一条委托提醒</h4>
          <ol>
            <li>先为 B 队订阅手机或邮件，两个渠道可以分别设置。</li>
            <li>选「分步演练」逐路模拟排队、受理、送达和失败。选「一键回放」直接查看成交与撤单结果。</li>
            <li>对照送达后不同时间的首条合格报价，检查错过的交易条件。</li>
          </ol>
        </section>
      ) : (
        <>
          <div className="pilot-sections">
            <Segmented
              label="通知记录"
              value={section}
              onChange={select}
              options={dispatch.readOnly ? pages : livePages}
            />
            <span>
              {follow.firstConfirmedAt
                ? '委托首次确认送达 ' + follow.firstConfirmedAt
                : '委托送达未证实'}
            </span>
          </div>
          {section === 'mail' && !dispatch.readOnly ? (
            <Mailbox
              boxes={mailboxes}
              busy={dispatch.disabled}
              open={() => {
                inspect.current = true
                select('timeline')
              }}
            />
          ) : section === 'delay' ? (
            <Delays follow={follow} />
          ) : (
            <Timeline events={follow.timeline} />
          )}
        </>
      )}
    </section>
  )
}

export function Following({ follow, mailboxes, dispatch }: Props) {
  const result = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const landing = useRef<HTMLDivElement>(null)
  const [watch, showWatch] = useState(false)
  const visible = watch && !dispatch.readOnly
  const [exercise, inspect] = useState<'reports' | 'background' | null>(null)
  const current = dispatch.readOnly ? null : exercise
  const changed = useRef(false)
  useLayoutEffect(() => {
    if (!changed.current) return
    changed.current = false
    const target = visible ? landing.current : trigger.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: visible ? 'start' : 'nearest' })
  }, [visible])
  const jump = () => {
    result.current?.focus({ preventScroll: true })
    result.current?.scrollIntoView({ block: 'start' })
  }
  return (
    <>
      <div className="pilot-intro">
        <h3>通知演练</h3>
        <span>
          {current === 'background'
            ? '测试关窗、断网和更正，实际投递保持关闭'
            : current === 'reports'
              ? '分渠道复核合成报告，不改变现有订阅'
              : visible
                ? '基于 B 队两路开关的试算，不改变原委托'
                : '独立的虚构委托，与 B 队未通过的实验分开'}
        </span>
        {!dispatch.readOnly && !current && (
          <button
            type="button"
            ref={trigger}
            className="link"
            onClick={() => {
              changed.current = true
              showWatch(v => !v)
            }}
          >
            {visible ? '返回 B 队委托' : '试验保留范围'}
          </button>
        )}
        {!visible && !dispatch.readOnly && current !== 'background' && (
          <button type="button" className="link" onClick={() => inspect(current ? null : 'reports')}>
            {current ? '返回通知演练' : '日报与周报'}
          </button>
        )}
        {!visible && !dispatch.readOnly && current !== 'reports' && (
          <button type="button" className="link" onClick={() => inspect(current ? null : 'background')}>
            {current ? '返回通知演练' : '关窗与重连'}
          </button>
        )}
        {!visible && !current && (
          <button type="button" className="link pilot-jump" onClick={jump}>
            查看 B 队委托 <ArrowDown size={14} aria-hidden />
          </button>
        )}
        <span className="pilot-stamp">实际外发 {follow.externalSends} 次</span>
      </div>
      {follow.restored && (
        <p role="status" className="pilot-note">
          从备份恢复的记录，请重新核对各渠道的订阅状态。
        </p>
      )}
      {current ? (
        <Suspense
          fallback={
            <p role="status" className="pilot-empty">
              正在读取通知样例…
            </p>
          }
        >
          {current === 'reports' ? <DigestReview /> : <BackgroundReview />}
        </Suspense>
      ) : (
        <div className="pilot-split pilot-follow">
          <Subscription follow={follow} dispatch={dispatch} onlyB={visible} />
          {visible ? (
            <div ref={landing} tabIndex={-1}>
              <Suspense fallback={<p className="pilot-empty">读取保留范围…</p>}>
                <WatchReview follow={follow} mailboxes={mailboxes} busy={dispatch.disabled} />
              </Suspense>
            </div>
          ) : (
            <Playback follow={follow} mailboxes={mailboxes} dispatch={dispatch} result={result} />
          )}
        </div>
      )}
    </>
  )
}
