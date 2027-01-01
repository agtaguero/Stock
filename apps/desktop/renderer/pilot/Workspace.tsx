import { Fragment, Suspense, lazy, useLayoutEffect, useRef, useState } from 'react'
import { CircleAlert, History, LockKeyhole, RefreshCw } from 'lucide-react'
import type { PilotPage } from './navigation'
import type { ImpactTrial } from './impact'
import { readOnly, usePilot } from './usePilot'
import { Study } from './Study'
import { CloudTest, Teams } from './Research'
import { Following } from './Following'
import { Archive, actionLabel, type Historical } from './Archive'
import { recordedAt } from './formatting'
import './workspace.css'

type Props = { page: PilotPage; tabId: string; navigate: (target: PilotPage) => void }

const Monthly = lazy(() =>
  import('./Monthly').catch(() => ({
    default: () => (
      <p className="pilot-empty" role="alert">
        月报样例未能载入。请检查本机应用是否完整。
      </p>
    ),
  })),
)

const Authority = lazy(() =>
  import('./Authority').catch(() => ({
    default: () => (
      <p className="pilot-empty" role="alert">
        总监复核样例未能载入。请检查本机应用是否完整。
      </p>
    ),
  })),
)

export default function Workspace({ page, navigate, tabId }: Props) {
  const illustration = page === 'month' || page === 'director'
  const current = usePilot(!illustration)
  const { pending, error, refresh } = current
  const [archive, browse] = useState(false)
  const [impact, updateImpact] = useState<ImpactTrial>({ count: 0, stopped: false })
  const [history, setHistory] = useState<(Historical & { origin: PilotPage }) | null>(null)
  const data = history?.data ?? current.data
  const dispatch = history ? readOnly : current.dispatch
  const scroller = useRef<HTMLDivElement>(null)

  const previousHistory = useRef(history)
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
    if (history !== previousHistory.current) {
      previousHistory.current = history
      document.getElementById(tabId)?.focus({ preventScroll: true })
    }
  }, [page, history, tabId])

  const show = (result: Historical) => {
    browse(false)
    setHistory({ ...result, origin: history?.origin ?? page })
    navigate(result.entry.action === 'run' ? 'cloud' : 'follow')
  }
  const returnToCurrent = async () => {
    if (!history || !(await refresh(history.entry.revision))) return
    setHistory(null)
    navigate(history.origin)
  }
  const source = current.source
  if (illustration)
    return (
      <>
        <div className="pilot-scroll" ref={scroller}>
          <Suspense
            fallback={
              <p className="pilot-empty" role="status">
                正在载入固定样例…
              </p>
            }
          >
            {page === 'month' ? <Monthly readOnly={!!history} /> : <Authority />}
          </Suspense>
        </div>
        <footer className="pilot-status" data-warning={!!error}>
          <div role="status">
            <LockKeyhole size={14} aria-hidden />
            <span>
              {history
                ? `历史记录 ${history.entry.revision} 已保留，切回原分区可继续查看。`
                : pending === 'command'
                  ? '其他分区正在等待本机回执。'
                  : error
                    ? '其他分区的本机回执待核。'
                    : page === 'month'
                      ? '本机核对 · 不读取账户，不保存自填金额'
                      : '固定样例 · 不读取或修改个人记录'}
            </span>
          </div>
        </footer>
      </>
    )
  const message = history
    ? '当时回执 · ' + history.entry.message
    : (page === 'study' || page === 'cloud') && data?.revision === 0
      ? '仅本机复核，未调用模型或发送消息。'
      : source === page || data?.revision === 0
        ? data?.message
        : '已读取本机演练记录。'

  return (
    <>
      {history && (
        <div className="pilot-history">
          <span role="status">
            <b>
              <LockKeyhole size={14} aria-hidden />
              历史记录 {history.entry.revision} · 只读
            </b>
            <span>
              {actionLabel(history.entry.action)} · {recordedAt(history.entry.recordedUtc)}（上海）
            </span>
          </span>
          <button
            type="button"
            className="button primary"
            aria-disabled={!!pending}
            onClick={() => void returnToCurrent()}
          >
            返回当前
          </button>
        </div>
      )}
      <div className="pilot-scroll" ref={scroller} aria-busy={!!pending}>
        <Fragment key={history?.entry.revision ?? 'current'}>
          {!data ? (
            <div className="pilot-empty">
              {error ? '尚未读到演练记录，请核对本机后台。' : '正在核对本机演练记录…'}
            </div>
          ) : page === 'study' ? (
            <Study
              study={data.research.study}
              readOnly={!!history}
              impact={impact}
              updateImpact={updateImpact}
            />
          ) : page === 'teams' ? (
            <Teams research={data.research} readOnly={!!history} />
          ) : page === 'cloud' ? (
            <CloudTest cloud={data.research.cloud} dispatch={dispatch} />
          ) : (
            <Following follow={data.follow} mailboxes={data.mailboxes} dispatch={dispatch} />
          )}
        </Fragment>
      </div>
      <footer className="pilot-status" data-warning={!!error}>
        <div role={error ? 'alert' : 'status'} aria-atomic="true">
          {error ? (
            <>
              <CircleAlert size={15} />
              <span>
                {error}{' '}
                {history
                  ? '仍在查看历史记录。请重试返回当前。'
                  : data && '当前仅显示上次确认的记录。请重新读取后核对，操作不会自动重发。'}
              </span>
            </>
          ) : (
            <>
              {data && !history && <b>记录 {data.revision}</b>}
              <span>{pending === 'read' ? '正在读取…' : pending ? '正在等候本机回执…' : message}</span>
            </>
          )}
        </div>
        <div>
          {data && (
            <button
              type="button"
              className="link"
              aria-disabled={!!pending || !!error}
              onClick={() => !pending && !error && browse(true)}
            >
              <History size={14} aria-hidden />
              操作记录
            </button>
          )}
          {!history && (
            <button
              type="button"
              className="link"
              aria-disabled={!!pending}
              onClick={() => void refresh()}
            >
              <RefreshCw size={13} aria-hidden /> 重新读取
            </button>
          )}
        </div>
      </footer>
      {archive && data && (
        <Archive database={data.database} scope={data.scope} show={show} close={() => browse(false)} />
      )}
    </>
  )
}
