import { useEffect, useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import type { FileComparison, FileQuery } from '@stock/contracts'
import { formats, problem, whole, yuan } from './values'
import './file-check.css'

type Side = 'A' | 'B'
type Group = FileComparison['groups'][number]
type Code = FileComparison['fields'][number]['field']
const kinds: Record<Group['kind'], string> = {
  different: '数值不同',
  incomplete: '有缺项',
  onlyA: '仅 A 有记录',
  onlyB: '仅 B 有记录',
  conflict: '停牌冲突',
  halted: '均标停牌',
  equal: '七项一致',
}
const states = { traded: '有成交', suspended: '停牌', absent: '无当日记录' }
const fields: Record<Code, string> = {
  openFen: '开盘',
  highFen: '最高',
  lowFen: '最低',
  closeFen: '收盘',
  preCloseFen: '前收',
  amountFen: '成交额',
  volumeShares: '成交量',
}
const show = (field: Code, n: number | null) =>
  n === null ? '缺项' : field === 'volumeShares' ? whole(n) + ' 股' : yuan(n) + ' 元'

function Picker({
  side,
  file,
  setFile,
  disabled,
  report,
}: {
  side: Side
  file?: File
  setFile: (file: File) => void
  disabled: boolean
  report?: FileComparison['a']
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="file-pick">
      <div className="local-actions">
        <b>文件 {side}</b>
        <input
          type="file"
          accept=".csv,.json"
          ref={input}
          aria-label={'选择日线文件 ' + side}
          hidden
          disabled={disabled}
          onChange={e => {
            const selected = e.target.files?.[0]
            e.target.value = ''
            if (selected) setFile(selected)
          }}
        />
        <button
          className="button"
          type="button"
          disabled={disabled}
          onClick={() => input.current?.click()}
          aria-label={(file ? '重选文件 ' : '选择文件 ') + side}
        >
          <FileUp size={14} />
          {file ? '重选' : '选择文件'}
        </button>
      </div>
      <p className="muted" aria-live="polite">
        {file ? whole(file.size) + ' 字节' : '未选择'}
        {report && ' · ' + formats[report.format]}
      </p>
      {report && (
        <>
          <p>
            {report.first} 至 {report.last}
          </p>
          <p className="muted">
            {whole(report.symbols)} 只　成交 {whole(report.trades)} 条　停牌 {whole(report.suspended)}{' '}
            条　重复 {whole(report.duplicates)} 条
          </p>
          {report.warnings.length > 0 && (
            <details className="file-warnings">
              <summary>
                文件 {side} 检查提示 · {report.warnings.length}
              </summary>
              {report.warnings.map(x => (
                <p key={x}>{x}</p>
              ))}
            </details>
          )}
        </>
      )}
    </div>
  )
}

type Browse = {
  busy: boolean
  load: (filter: FileQuery) => void
}
type IssueGroup = Group & { kind: FileQuery['kind'] }

function Pages({
  current: g,
  size,
  query,
  busy,
  load,
}: Browse & { current: IssueGroup; size: number; query: string }) {
  const last = Math.ceil(g.matched / size)
  const go = (page: number) => load({ query, kind: g.kind, page })
  if (last < 2) return null
  return (
    <nav className="file-pages" aria-label="待核明细翻页">
      <button className="button" type="button" disabled={busy || g.page === 1} onClick={() => go(1)}>
        首页
      </button>
      <button
        className="button"
        type="button"
        disabled={busy || g.page === 1}
        onClick={() => go(g.page - 1)}
      >
        上一页
      </button>
      <span role="status">
        第 {g.page} / {last} 页
      </span>
      <button
        className="button"
        type="button"
        disabled={busy || g.page === last}
        onClick={() => go(g.page + 1)}
      >
        下一页
      </button>
      <button
        className="button"
        type="button"
        disabled={busy || g.page === last}
        onClick={() => go(last)}
      >
        末页
      </button>
    </nav>
  )
}

function Results({ result: r, busy, load }: { result: FileComparison } & Browse) {
  const flags = r.groups.filter(
    (g): g is IssueGroup => g.kind !== 'equal' && g.kind !== 'halted' && g.matched > 0,
  )
  const count = (kind: Group['kind']) => r.groups.find(g => g.kind === kind)?.count ?? 0
  const matched = count('equal')
  const pending = r.union - matched - count('halted')
  const [kind, choose] = useState(flags[0]?.kind)
  const selected = flags.find(g => g.kind === kind) ?? flags[0]
  const [draft, edit] = useState(r.query)
  const filter = (query: string) => load({ query, kind: selected?.kind ?? 'different', page: 1 })
  const from = selected ? (selected.page - 1) * r.pageSize : 0
  const found = flags.reduce((n, g) => n + g.matched, 0)
  const covered = r.groups.reduce((n, g) => n + g.matched, 0)

  return (
    <section className="file-results" aria-label="整表核对结果">
      <div role="status" className="file-conclusion">
        <strong>
          {!r.pairedTrades
            ? '没有双方均有成交的记录'
            : pending
              ? whole(pending) + ' 条待核'
              : '双方成交记录的七项数值一致'}
        </strong>
        <p className="muted">
          共 {whole(r.union)} 个证券与日期组合，双方均有成交 {whole(r.pairedTrades)} 条，七项一致{' '}
          {whole(matched)} 条，均标停牌 {whole(count('halted'))} 条。
        </p>
      </div>
      <p className={r.identicalBytes ? 'warning' : 'muted'}>
        {r.identicalBytes
          ? '两份文件字节完全相同，请核对所选文件。'
          : r.sameFormatFamily
            ? '两份文件属于同一格式系列。请另行核对来源。'
            : '文件格式无法证明两份数据来自独立上游。'}
      </p>
      {pending > 0 && (
        <>
          <form
            className="file-find"
            role="search"
            aria-label="筛选待核记录"
            onSubmit={e => {
              e.preventDefault()
              filter(draft)
            }}
          >
            <input
              aria-label="待核证券代码"
              placeholder="输入代码或前几位"
              value={draft}
              maxLength={9}
              disabled={busy}
              autoComplete="off"
              pattern="([0-9]{0,6}|[0-9]{6}[.](SH|SZ|BJ))"
              title="请输入六位证券代码、数字前缀或带市场后缀的完整代码"
              onChange={e => edit(e.target.value.trim().toUpperCase())}
            />
            <button type="submit" className="button" disabled={busy || draft === r.query}>
              筛选明细
            </button>
            {(draft || r.query) && (
              <button
                type="button"
                className="link"
                disabled={busy}
                onClick={() => {
                  edit('')
                  if (r.query) filter('')
                }}
              >
                清除筛选
              </button>
            )}
          </form>
          {r.query && (
            <p role="status" className="muted">
              代码 {r.query} ·{' '}
              {covered
                ? '命中 ' + whole(covered) + ' 条，待核 ' + whole(found) + ' 条'
                : '两份文件均未找到'}
              。整表统计不变。
            </p>
          )}
        </>
      )}
      {flags.length > 0 && (
        <>
          <div className="file-kinds" role="group" aria-label="按原因查看待核记录">
            {flags.map(g => (
              <button
                type="button"
                aria-pressed={selected?.kind === g.kind}
                disabled={busy}
                onClick={() => choose(g.kind)}
                key={g.kind}
              >
                {kinds[g.kind]} {whole(g.matched)}
              </button>
            ))}
          </div>
          {selected && (
            <>
              <p className="muted">
                按代码和日期排序，显示第 {whole(from + 1)} 至 {whole(from + selected.examples.length)}{' '}
                条，共 {whole(selected.matched)} 条。数值不同且有缺项时计入数值不同。
              </p>
              <Pages current={selected} size={r.pageSize} query={r.query} busy={busy} load={load} />
              <ol className="file-issues">
                {selected.examples.map(item => (
                  <li key={item.symbol + item.date}>
                    <div>
                      <b>{item.symbol}</b>
                      <time>{item.date}</time>
                    </div>
                    <div>
                      {item.issues.length ? (
                        item.issues.map(issue => (
                          <p key={issue.field}>
                            <b>{fields[issue.field]}</b>　A {show(issue.field, issue.a)}　B{' '}
                            {show(issue.field, issue.b)}
                          </p>
                        ))
                      ) : (
                        <p>
                          A {states[item.a]}　B {states[item.b]}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}
        </>
      )}
      {r.pairedTrades > 0 && (
        <details className="local-guide">
          <summary>逐项统计 · 只计双方有成交的 {whole(r.pairedTrades)} 条</summary>
          <div className="local-table" tabIndex={0} role="region" aria-label="七个字段统计">
            <table>
              <thead>
                <tr>
                  <th scope="col">字段</th>
                  <th scope="col">一致</th>
                  <th scope="col">不同</th>
                  <th scope="col">缺项</th>
                </tr>
              </thead>
              <tbody>
                {r.fields.map(f => (
                  <tr key={f.field}>
                    <th scope="row">{fields[f.field]}</th>
                    <td>{whole(f.equal)}</td>
                    <td className={f.different ? 'warning' : ''}>{whole(f.different)}</td>
                    <td>{whole(f.missing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            任一侧缺前收或成交额均计为缺项。前收保留原值，成交量统一为股，金额统一为元。名称不参与比较。
          </p>
        </details>
      )}
    </section>
  )
}

function discardReview(ticket: string) {
  if (ticket) void window.guanchao.dailyEndReview(ticket).catch(() => {})
}

export function FileCheck() {
  const [files, set] = useState<Partial<Record<Side, File>>>({})
  const [report, display] = useState<FileComparison>()
  const [busy, mark] = useState(false)
  const [error, warn] = useState('')
  const alive = useRef(false)
  const working = useRef(false)
  // Reuse the initial byte snapshot to prevent mismatched pages if a file changes on disk.
  const snapshot = useRef<readonly [Uint8Array, Uint8Array] | null>(null)
  const review = useRef('')
  function release() {
    snapshot.current = null
    discardReview(review.current)
    review.current = ''
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      release()
    }
  }, [])
  function change(side: Side, file: File) {
    if (working.current) return
    release()
    const valid = file.size > 0 && file.size <= 4194304
    set(prev => ({ ...prev, [side]: valid ? file : undefined }))
    display(undefined)
    warn(valid ? '' : '文件 ' + side + ' 需要非空且不超过 4 MiB')
  }
  async function compare(filter?: FileQuery) {
    if (working.current || !files.A || !files.B) return
    working.current = true
    mark(true)
    if (!filter) {
      display(undefined)
      release()
    }
    warn('')
    try {
      let pair = snapshot.current
      if (!pair) {
        const [a, b] = await Promise.all([files.A.arrayBuffer(), files.B.arrayBuffer()]).catch(() => {
          throw new Error('文件读取不完整，请重新选择')
        })
        if (!alive.current) return
        pair = [new Uint8Array(a), new Uint8Array(b)]
      }
      // Page changes send only the filter and the current local capability. An
      // expired index or restarted service can be rebuilt from the same frozen pair.
      if (filter && review.current) {
        const cached = await window.guanchao.dailyReviewPage(review.current, filter)
        if (!alive.current) return
        if (cached) {
          display(cached)
          return
        }
      }
      const { ticket, result } = await window.guanchao.dailyBeginReview(pair[0], pair[1], filter)
      if (!alive.current) {
        discardReview(ticket)
        return
      }
      snapshot.current = pair
      review.current = ticket
      display(result)
    } catch (e) {
      if (alive.current) warn(problem(e))
    } finally {
      working.current = false
      if (alive.current) mark(false)
    }
  }
  return (
    <section className="check-files" aria-label="核对两份本机日线">
      <div className="local-banner">
        <div>
          <strong>核对两份日线</strong>
          <p className="muted">按证券和日期双向查找，覆盖两份文件全部记录。不保存，不发送给模型。</p>
        </div>
      </div>
      <div className="file-pair">
        {(['A', 'B'] as const).map(side => (
          <Picker
            side={side}
            key={side}
            disabled={busy}
            file={files[side]}
            setFile={file => change(side, file)}
            report={side === 'A' ? report?.a : report?.b}
          />
        ))}
      </div>
      <div className="local-actions file-controls">
        <span>每份最多 4 MiB、20,000 行，须为不复权日线。</span>
        {(files.A || files.B || error) && (
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => {
              release()
              set({})
              display(undefined)
              warn('')
            }}
          >
            清空文件
          </button>
        )}
        <button
          type="button"
          className="primary button"
          disabled={busy || !files.A || !files.B}
          onClick={() => void compare()}
        >
          核对两份文件
        </button>
      </div>
      {busy && (
        <p role="status" className="local-info">
          正在逐日核对两份文件
        </p>
      )}
      {error && (
        <p role="alert" className="warning local-info">
          {error}
        </p>
      )}
      {report && <Results result={report} busy={busy} load={filter => void compare(filter)} />}
    </section>
  )
}
