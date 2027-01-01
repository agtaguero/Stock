import { shanghaiStamp, type SessionFactorTable } from '@stock/contracts'
import {
  factorLabel,
  origins,
  ratios,
  originText,
  ratioText,
  coverage,
  availableText,
  type Bucket,
  type Evidence,
  type FactorCounts,
} from './sessionFactors'
import './session-factors.css'

export type FactorControl = {
  day?: SessionFactorTable
  previous?: SessionFactorTable
  error: string
  read: () => void
  clear: () => void
}

function fileTime(t: SessionFactorTable) {
  return (
    <p className="factor-stamp" key={t.date}>
      {t.date} · 已读 {t.total} 行 · 范围外 {t.outside} · 因子异常 {t.badFactor} · 可用{' '}
      {t.entries.length}
      <br />
      发起 {shanghaiStamp(t.requestedAt)}，收到 {shanghaiStamp(t.receivedAt)}，校验{' '}
      {shanghaiStamp(t.checkedAt)}。
    </p>
  )
}

export function FactorGrid({
  control,
  active,
  select,
  report,
  busy,
  disabled,
  day,
  previous,
}: {
  control: FactorControl
  active: Bucket | null
  select: (value: Bucket | null) => void
  report: FactorCounts | null
  busy: boolean
  disabled: boolean
  day: string
  previous: string
}) {
  function count(key: Bucket, caption?: string) {
    const n = report?.select(key).length ?? 0
    return (
      <button
        type="button"
        key={key}
        className="factor-count"
        aria-label={factorLabel(key) + ' ' + n + ' 只'}
        data-bucket={key}
        disabled={!n}
        aria-pressed={active === key}
        onClick={() => select(active === key ? null : key)}
      >
        {caption && <span>{caption}</span>}
        <b>{n}</b>
      </button>
    )
  }
  const complete = !!control.day && !!control.previous
  return (
    <section className="factor-grid" aria-label="两日因子核对">
      <div className="factor-header">
        <strong>用因子核对昨收参考</strong>
        {!complete && (
          <button type="button" className="button" disabled={disabled || busy} onClick={control.read}>
            {control.day ? '另查前日因子 ' + previous : '查当日因子 ' + day}
          </button>
        )}
        {(control.day || control.error) && (
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => {
              select(null)
              control.clear()
            }}
          >
            清除因子
          </button>
        )}
      </div>
      {!complete && (
        <p>
          {control.day ? '已取 ' + day + ' 当日因子，还需前日因子。' : '分两次查当日和前日累计因子。'}
          每次只向发财树发送表中一个日期，不发送筛选或收藏。
        </p>
      )}
      {control.error && <p role="alert">{control.error} 原价表仍可查看。</p>}
      {report ? (
        <>
          <div className="factor-panes">
            <table>
              <caption>前收换算后与当日参考比较 · 共 {report.select('all').length} 只</caption>
              <thead>
                <tr>
                  <th scope="col">换算前</th>
                  {ratios.map(k => (
                    <th key={k} scope="col">
                      {ratioText[k]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {origins.map(m => (
                  <tr key={m}>
                    <th scope="row">{originText[m]}</th>
                    {ratios.map(r => (
                      <td key={r}>{count(`${m}-${r}`)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="factor-groups">
              {coverage.map(k => count(k, availableText[k]))}
              {count('changedFactor', '因子有变化')}
              {count('redirected', '改用前收会改判')}
            </div>
          </div>
          <p role="status">
            {active
              ? '已筛选 ' + factorLabel(active) + '，再点一次取消。'
              : '点数字看对应代码，和上方涨跌分组一次只选一种。'}
            按当前市场、收藏与搜索统计，只计两日均有原价的代码。
          </p>
          <p>前日收盘 × 前日因子 ÷ 当日因子。先比精确值，再四舍五入到分。不会替换原价或昨收参考。</p>
        </>
      ) : complete ? (
        <p role="alert">四张表的来源、记录或时间不符，请清除后重新核对。</p>
      ) : null}
      {control.day && (
        <details>
          <summary>核对因子文件与本机时间</summary>
          {fileTime(control.day)}
          {control.previous && fileTime(control.previous)}
          <p>
            两张因子表和原价表来自同一服务。异常值和缺行都记缺因子。缺因子、缺参考或换算超出可显示范围的行归待核。相符不能确认具体公司行为或历史可见版本。
          </p>
        </details>
      )}
    </section>
  )
}

export function FactorLine({ value: v, yuan }: { value: Evidence; yuan: (n: number | null) => string }) {
  return (
    <div className="factor-line">
      <strong>换算核对 · {ratioText[v.ratio]}</strong>
      <span>
        前日因子 {v.first ?? '缺项'}　当日因子 {v.last ?? '缺项'}
      </span>
      <span>
        前收 {yuan(v.close)}　换算到分 {v.adjusted === null ? '待核' : yuan(v.adjusted)}　昨收参考{' '}
        {yuan(v.prior)}
      </span>
      {v.ratio === 'missing' && (
        <small>
          {v.has !== 'both'
            ? availableText[v.has] + '因子'
            : v.prior === null
              ? '无昨收参考。换算仅供核对，不回填。'
              : '换算后超出可显示范围。'}
        </small>
      )}
    </div>
  )
}
