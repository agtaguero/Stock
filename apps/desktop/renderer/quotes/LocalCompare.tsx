import { useRef, useState } from 'react'
import { Database, BookOpenCheck } from 'lucide-react'
import {
  shanghaiStamp,
  type LocalEdition,
  type OnlineQuote,
  type AdjustedHistory,
} from '@stock/contracts'
import { problem, sources, stamp, yuan } from '../local/values'
import { archiveQuery, beforeQuery, reconcileArchive } from './archive'
import { FileFactors } from './FileFactors'
import { DailyProof } from './DailyProof'
import './local-compare.css'

const kinds = {
  same: '一致',
  different: '有差异',
  online: '仅在线',
  file: '仅本机',
  neither: '双方缺行',
}
const refs = { matches: '同上日收盘', different: '与上日不同', missing: '缺前收', unpaired: '缺对照日' }
type Archive = NonNullable<ReturnType<typeof reconcileArchive>>

function Matched({ value }: { value: Archive }) {
  const [diff, setDiff] = useState(false)
  const { rows, same, different, single, absent, start, end, source, version, committed, skipped } =
    value
  const shown = diff ? rows.filter(r => r.kind !== 'same') : rows
  return (
    <section aria-label="本机与在线日线结果">
      <div className="basis-totals" role="status">
        <span>
          收盘一致 <b>{same}</b>
        </span>
        <span>
          收盘不同 <b>{different}</b>
        </span>
        <span>
          仅单侧 <b>{single}</b>
        </span>
        <span>
          双方缺行 <b>{absent}</b>
        </span>
      </div>
      <div className="basis-controls">
        <span>
          {start} 至 {end} · {sources[source]} #{version}
        </span>
        <label>
          <input type="checkbox" checked={diff} onChange={e => setDiff(e.target.checked)} />
          只看收盘差异与缺项
        </label>
      </div>
      {shown.length ? (
        <div role="region" aria-label="同股同日核对，单位元" tabIndex={0} className="online-table">
          <table aria-label="本机与在线原价对照">
            <thead>
              <tr>
                {[
                  '交易日',
                  '在线收盘',
                  '本机收盘',
                  '核对结果',
                  '文件前收',
                  '本机前收核对',
                  '文件状态',
                  '行版本',
                ].map(h => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ day, kind, quoteFen, point }) => (
                <tr key={day}>
                  <th scope="row">{day}</th>
                  <td>{yuan(quoteFen ?? null)}</td>
                  <td>{yuan(point?.closeFen ?? null)}</td>
                  <td className={kind === 'different' ? 'warning' : ''}>{kinds[kind]}</td>
                  <td>{yuan(point?.referenceFen ?? null)}</td>
                  <td>{point ? refs[point.reference] : '—'}</td>
                  <td>{!point ? '—' : point.status === 'file-trading' ? '标注有交易' : '未知'}</td>
                  <td>{point ? '#' + point.version : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p role="status">没有收盘差异或缺行。</p>
      )}
      <details className="quote-proof">
        <summary>复查所用日线版本</summary>
        <p>
          本机保存于 {stamp(committed)}
          ，按该版本回看同一来源。每行使用当时可见的最后一个版本。快照编号仅标识本机记录。
        </p>
        <code>{value.digest}</code>
      </details>
      <p className="online-note">
        单位为元。按本机版本已收盘的范围和查询日筛选，最多 366 个自然日。未纳入在线记录 {skipped}{' '}
        条。前收只与本机前一交易日收盘比较。未标明状态或缺行不能推断停牌。
      </p>
    </section>
  )
}

function ArchiveCheck({ quote }: { quote: OnlineQuote }) {
  const [list, setList] = useState<LocalEdition[]>()
  const [more, setMore] = useState(false)
  const [selection, select] = useState<number>()
  const [report, show] = useState<Archive>()
  const [pending, mark] = useState(false)
  const [message, warn] = useState('')
  const busy = useRef(false)
  function reset() {
    show(undefined)
    warn('')
  }
  async function run(task: () => Promise<void>) {
    if (busy.current) return
    busy.current = true
    mark(true)
    reset()
    try {
      await task()
    } catch (err) {
      warn(problem(err))
    } finally {
      mark(false)
      busy.current = false
    }
  }
  function load(older = false) {
    void run(async () => {
      const previous = older && list ? list : []
      const next = await window.guanchao.dailyEditions(previous.at(-1)?.id)
      const versions = previous.concat(next)
      setList(versions)
      setMore(next.length === 30)
      select(older && selection ? selection : versions.find(v => beforeQuery(v, quote))?.id)
    })
  }
  function compare() {
    void run(async () => {
      const edition = list?.find(v => v.id === selection)
      const query = edition && archiveQuery(edition, quote)
      if (!edition || !query) throw Error('该版本下没有可对照的历史区间。请选择其他版本。')
      const response = await window.guanchao.dailyAsOf(query)
      const result = reconcileArchive(quote, edition, response)
      if (!result) throw Error('本机记录与所选版本、时点或标的不符，请重新核对。')
      show(result)
    })
  }
  return (
    <section aria-label="按本机已保存版本核对">
      <div className="basis-load">
        <div>
          <strong>核对已保存的日线</strong>
          <p className="online-note">
            先选本机版本，再核对 {quote.symbol}{' '}
            的收盘、文件前收和状态。只向本机后台提交代码、区间和版本号。
          </p>
        </div>
        <button className="button" type="button" disabled={pending} onClick={() => load()}>
          <Database size={15} aria-hidden />
          {list ? '重读版本' : '读取本机版本'}
        </button>
      </div>
      {list &&
        (list.length ? (
          <>
            <div className="archive-picker">
              <select
                aria-label="选择本机版本"
                value={selection ?? ''}
                disabled={pending}
                onChange={e => {
                  select(Number(e.target.value))
                  reset()
                }}
              >
                {!selection && (
                  <option disabled value="">
                    暂无可选版本
                  </option>
                )}
                {list.map(v => (
                  <option key={v.id} value={v.id} disabled={!beforeQuery(v, quote)}>
                    #{v.id} · {sources[v.summary.source]} · {stamp(v.committed)}
                    {!beforeQuery(v, quote) ? ' · 查询后保存' : ''}
                  </option>
                ))}
              </select>
              {more && (
                <button className="link" type="button" disabled={pending} onClick={() => load(true)}>
                  更早版本
                </button>
              )}
              <button
                type="button"
                className="button"
                disabled={pending || !selection}
                onClick={compare}
              >
                <BookOpenCheck size={15} aria-hidden />
                逐日核对
              </button>
            </div>
            {!selection && (
              <p className="online-note">
                仅能查看查询发起时已保存的版本。需要使用后来保存的记录，请重新手动查询行情。
              </p>
            )}
          </>
        ) : (
          <p role="status">
            暂无日线版本。可从主窗口的「导入本机日线」保存有权使用的文件，再手动查询行情。
          </p>
        ))}
      {pending && <p role="status">正在读取本机记录…</p>}
      {message && <p role="alert">{message}</p>}
      {report && <Matched value={report} />}
    </section>
  )
}

export default function LocalCompare({
  quote,
  history,
}: {
  quote: OnlineQuote
  history?: AdjustedHistory
}) {
  return (
    <section aria-label="本机对照" className="basis-check quote-local">
      <p className="online-note">
        仅核对上海日期 {shanghaiStamp(quote.evidence.requestedAt).slice(0, 10)}{' '}
        之前的记录。以下各项可分别使用，不发起行情请求。
      </p>
      <ArchiveCheck quote={quote} />
      <DailyProof quote={quote} />
      <FileFactors quote={quote} history={history} />
      <p className="online-note">
        切换视图即清除本次对照。文件不能证明在线行情的昨收基准、交易状态或来源独立性，核对不会更新报价或入库。
      </p>
    </section>
  )
}
