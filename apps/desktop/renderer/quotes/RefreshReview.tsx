import { memo, useState } from 'react'
import { ArrowLeftRight, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { shanghaiStamp } from '@stock/contracts'
import { useFreshDetails } from './useFreshDetails'
import {
  observedOn,
  type FieldPair,
  type PairedDay,
  type RefreshRow,
  type RefreshView,
} from './watchRefresh'
import { money } from './DayChart'
import './refresh-review.css'

const fields = {
  open: '开盘价',
  high: '最高价',
  low: '最低价',
  last: '返回价',
  lots: '成交量',
  amount: '成交额',
  turnover: '换手率',
}
const states = {
  equal: '相同',
  unreported: '两次都缺',
  supplied: '本次补齐',
  removed: '本次缺失',
  different: '数值变化',
}
const unavailable = { onlyOlder: '本次未返回', onlyNewer: '上次未返回', neither: '两次未返回' }
const tiers = {
  'market-and-code': '已核市场和代码',
  'request-only': '按请求关联',
  'code-only': '仅回显代码',
}

function localStamp(ms: number) {
  return shanghaiStamp(ms) + '.' + String(ms % 1000).padStart(3, '0')
}

function display(value: number | null, field: FieldPair['field']) {
  if (value === null) return '缺项'
  if (field === 'amount' || field === 'lots' || field === 'turnover') {
    const unit = field === 'turnover' ? '%' : field === 'amount' ? ' 元' : ' 手'
    const str = String(value)
    const dot = str.indexOf('.')
    if (dot > 0 && str.length > 12)
      return (
        <>
          {str.slice(0, dot)}
          <wbr />
          {str.slice(dot)}
          {unit}
        </>
      )
    return str + unit
  }
  return money(value) + ' 元'
}

function describe(row: RefreshRow) {
  if (row.availability !== 'both') return unavailable[row.availability]
  if (!row.shared.length) return '无共同日期'
  if (row.totals.changed) return row.totals.changed + ' 日有差异'
  if (row.onlyNewer.length || row.onlyOlder.length) return '日期有进出'
  return row.totals.incomplete ? '有共同缺项' : '七项相同'
}

function WindowInfo({
  title,
  moment,
  range,
}: {
  title: string
  moment: RefreshView['older']
  range: RefreshRow['older']
}) {
  return (
    <div>
      <b>
        {title}
        {moment.crossed ? ' · 查询跨日' : ''}
      </b>
      <p>
        发起 {localStamp(moment.requestedAt)}
        <br />
        接收 {localStamp(moment.receivedAt)}
        <br />
        核对 {localStamp(moment.checkedAt)}
      </p>
      {range ? (
        <p>
          {range.first} 至 {range.last} · {range.count} 日<br />
          {tiers[range.identity]}
          {range.stale && ' · 源端旧缓存'}
          {range.degraded && ' · 已降级'}
        </p>
      ) : (
        <p>这次没有返回该代码。</p>
      )}
    </div>
  )
}

function Comparison({ day, view }: { day: PairedDay; view: RefreshView }) {
  return (
    <>
      <p className="wr-caption" role="status">
        {day.date}　{day.changes ? day.changes + ' 项有差异' : '可比项均相同'}
        {day.missing ? ' · ' + day.missing + ' 项两次都缺' : ''}
      </p>
      <table aria-label={day.date + ' 七项原数'} className="wr-grid">
        <thead>
          <tr>
            <th scope="col">项目</th>
            <th scope="col">
              上次<small>{observedOn(day.date, view.older)}</small>
            </th>
            <th scope="col">
              本次<small>{observedOn(day.date, view.newer)}</small>
            </th>
          </tr>
        </thead>
        <tbody>
          {day.fields.map(({ field, state, older, newer }) => (
            <tr key={field} data-state={state}>
              <th scope="row">
                {fields[field]}
                <small>{states[state]}</small>
              </th>
              <td>{display(older, field)}</td>
              <td>{display(newer, field)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

function Days({ view, row }: { view: RefreshView; row: RefreshRow }) {
  const [only, setOnly] = useState(row.totals.changed > 0)
  const [date, pick] = useState('')
  const choices = only ? row.shared.filter(day => day.changes) : row.shared
  const index = Math.max(
    0,
    choices.findIndex(day => day.date === date),
  )
  const day = choices[index]
  if (row.availability !== 'both')
    return (
      <p className="wr-unpaired">
        {row.symbol}　{unavailable[row.availability]}。只比相邻两次成功查询，不用更早的价格填补。
      </p>
    )
  return (
    <>
      <div className="wr-count">
        <span>
          共同日期 <b>{row.shared.length}</b>
        </span>
        <span>
          有差异 <b>{row.totals.changed}</b>
        </span>
        <span>
          七项相同 <b>{row.totals.identical}</b>
        </span>
        <span>
          其余有共同缺项 <b>{row.totals.incomplete}</b>
        </span>
      </div>
      {(row.onlyNewer.length > 0 || row.onlyOlder.length > 0) && (
        <details className="wr-extra">
          <summary>
            仅本次 {row.onlyNewer.length} 日 · 仅上次 {row.onlyOlder.length} 日
          </summary>
          <p>仅本次　{row.onlyNewer.join('、') || '无'}</p>
          <p>仅上次　{row.onlyOlder.join('、') || '无'}</p>
          <p>两次各取最多 30 日。单独出现的日期可能来自窗口移动或数据缺口，不能据此推断停牌或删除。</p>
        </details>
      )}
      {day ? (
        <>
          <div className="wr-tools">
            <label>
              <input
                type="checkbox"
                checked={only}
                disabled={!row.totals.changed}
                onChange={e => {
                  setOnly(e.target.checked)
                  pick('')
                }}
              />
              只看有差异的日期
            </label>
            <div>
              <button
                type="button"
                disabled={!index}
                aria-label="比较更新一天"
                onClick={() => pick(choices[index - 1].date)}
              >
                <ChevronLeft size={15} aria-hidden />
              </button>
              <select aria-label="对照行情日" value={day.date} onChange={e => pick(e.target.value)}>
                {choices.map(d => (
                  <option value={d.date} key={d.date}>
                    {d.date}
                    {d.changes ? ' · ' + d.changes + ' 项' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={index + 1 >= choices.length}
                aria-label="比较更早一天"
                onClick={() => pick(choices[index + 1].date)}
              >
                <ChevronRight size={15} aria-hidden />
              </button>
            </div>
          </div>
          <Comparison view={view} day={day} />
        </>
      ) : (
        <p>两次没有共同日期。展开上方列表可核对各自返回的日期。</p>
      )}
    </>
  )
}

function Body({ view }: { view: RefreshView }) {
  const [pos, select] = useState(() =>
    Math.max(
      0,
      view.rows.findIndex(r => r.totals.changed),
    ),
  )
  const row = view.rows[pos]
  return (
    <div className="wr-body">
      <div className="wr-symbols" role="group" aria-label="切换刷新对照代码">
        {view.rows.map((r, i) => (
          <button type="button" key={r.symbol} aria-pressed={i === pos} onClick={() => select(i)}>
            <b>{r.symbol}</b>
            <span>{describe(r)}</span>
          </button>
        ))}
      </div>
      <Days key={row.symbol} view={view} row={row} />
      <details className="wr-extra" key={row.symbol + '-origin'}>
        <summary>核对两次查询的时间与来源</summary>
        <div className="wr-origin">
          <WindowInfo title="上次" moment={view.older} range={row.older} />
          <WindowInfo title="本次" moment={view.newer} range={row.newer} />
        </div>
        <p>
          A股数据 API ·
          未复权日线。时间均为本机记录，按北京时间显示。按发起日期区分当天与历史，跨午夜另列。
        </p>
      </details>
      <p>
        同一只股票按同一行情日比客户端读到的数值。相同不能证明刷新及时，变化也不能证明是新成交或正式更正。成交时刻、昨收基准与个股状态待核。
      </p>
    </div>
  )
}

export default memo(function RefreshReview({
  view,
  previous,
  reversed,
}: {
  view: RefreshView
  previous: boolean
  reversed: boolean
}) {
  const visit = useFreshDetails()
  const common = view.rows.filter(r => r.shared.length).length
  const changed = view.rows.filter(r => r.totals.changed).length
  return (
    <details className="wr-review" open={visit.open} onToggle={visit.onToggle}>
      <summary onClick={visit.onClick}>
        <b>
          <ArrowLeftRight size={15} aria-hidden />
          与上次比较
        </b>
        <span>
          {previous ? '上两次成功结果 · ' : ''}可比 {common} / {view.rows.length} 只 · 有差异 {changed}{' '}
          只
        </span>
        <ChevronDown size={15} aria-hidden />
      </summary>
      {visit.open && (
        <>
          <div className="wr-clock">
            <span>上次接收 {localStamp(view.older.receivedAt)}</span>
            <span>本次接收 {localStamp(view.newer.receivedAt)}</span>
          </div>
          {previous && <p className="wr-warning">仍显示上两次成功记录，未加入正在查询或失败的结果。</p>}
          {reversed && <p className="wr-warning">本机时钟已回拨。仅供核对之前的两次记录。</p>}
          <Body key={visit.generation} view={view} />
        </>
      )}
    </details>
  )
})
