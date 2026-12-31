import { useEffect, useRef, useState } from 'react'
import { FileUp, HardDrive, ShieldCheck, Search } from 'lucide-react'
import type {
  DailySeries,
  ImportPreview,
  LocalEdition,
  LocalProbe,
  ProbeCommand,
} from '@stock/contracts'
import { Segmented } from '@stock/ui'
import { IncomeCheck } from './IncomeCheck'
import { useJob } from './useJob'
import { FileCheck } from './FileCheck'
import { DailyChart } from './DailyChart'
import { AsOf } from './AsOf'
import { afterDay, changes, formats, move, previewState, sources, stamp, whole, yuan } from './values'
import './local.css'

const modes = [
  ['day', '日线文件'],
  ['files', '整表核对'],
  ['income', '利润表'],
  ['probe', '模型核验'],
] as const
const engines = [
  ['llamacpp', 'llama.cpp'],
  ['ollama', 'Ollama'],
] as const
const release = (ticket?: string | null) => {
  if (ticket) void window.guanchao.dailyDiscard(ticket).catch(() => {})
}

function FileNote({ summary: s }: { summary: LocalEdition['summary'] }) {
  return (
    <div className="file-note">
      <div>
        {formats[s.format]}　{s.first} 至 {s.last}　{whole(s.symbols)} 只 · {whole(s.rows)} 条
      </div>
      <p className="muted">
        新增 {whole(s.added)}　更正 {whole(s.changed)}　未变 {whole(s.unchanged)}　重复{' '}
        {whole(s.duplicates)}　停牌 {whole(s.suspended)}
      </p>
      {s.adjustment === 'daily-schema' && (
        <p className="warning">按 Tushare daily 口径换算。请核实原文件为未复权日线。</p>
      )}
      {s.warnings.map(n => (
        <div key={n} className="warning">
          {n}
        </div>
      ))}
      <details className="muted">
        <summary>文件校验记录</summary>
        <div>
          接收 {stamp(s.received)}　解析完成 {stamp(s.checked)} · 上海时间
        </div>
        <div className="dc-digest">SHA-256　{s.fileSha}</div>
      </details>
    </div>
  )
}

function ChangeReview({ data }: { data: ImportPreview }) {
  if (!data.discrepancies?.length) return null
  const shown = data.discrepancies.length
  return (
    <details className="change-review">
      <summary>
        对照文件值和重算值 · {whole(data.discrepancyCount)} 条
        {data.discrepancyCount > shown && '（显示前 ' + shown + ' 条）'}
      </summary>
      {data.discrepancies.map(row => {
        const delta = row.closeFen - row.preCloseFen
        const label = 'change-record-' + row.record
        return (
          <div className="change-row" key={row.record}>
            <div id={label}>
              第 {row.record} 条　{row.symbol}　{row.date}
              <span>
                文件前收 {yuan(row.preCloseFen)} 元　收盘 {yuan(row.closeFen)} 元
              </span>
            </div>
            <table aria-labelledby={label}>
              <thead>
                <tr>
                  <th scope="col">差异项</th>
                  <th scope="col">文件值</th>
                  <th scope="col">按前收重算</th>
                </tr>
              </thead>
              <tbody>
                {row.amount !== null && (
                  <tr>
                    <th scope="row">涨跌额</th>
                    <td>{row.amount} 元</td>
                    <td>
                      {delta > 0 ? '+' : ''}
                      {yuan(delta)} 元
                    </td>
                  </tr>
                )}
                {row.percent !== null && (
                  <tr>
                    <th scope="row">涨跌幅</th>
                    <td>{row.percent}%</td>
                    <td>{move(row.closeFen, row.preCloseFen)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )
      })}
      <p className="muted">仅列出能重算且结果不同的项目。序号按原文件顺序，不含表头。对照明细不保存。</p>
    </details>
  )
}

function Preview({
  data,
  confirm,
  close,
  busy,
}: {
  data: ImportPreview
  confirm: () => void
  close: () => void
  busy: boolean
}) {
  return (
    <section className="local-preview" aria-label="日线预览">
      <h3>核对导入差异</h3>
      <FileNote summary={data.summary} />
      <ChangeReview key={data.summary.fileSha} data={data} />
      <div className="local-table daily-sample" tabIndex={0} role="region" aria-label="日线抽样明细">
        <table>
          <caption>文件抽样 · 优先列出更正，最多 6 条，价格单位为元</caption>
          <thead>
            <tr>
              {['证券', '日期', '收盘', '文件前收', '涨跌幅', '开盘', '最高', '最低', '成交股数'].map(
                v => (
                  <th scope="col" key={v} className={v === '日期' ? 'sample-date' : undefined}>
                    {v}
                  </th>
                ),
              )}
            </tr>
          </thead>
          {data.sample.map(r => {
            const diff = changes(r)
            return (
              <tbody key={r.symbol + r.date}>
                <tr>
                  <th scope="row">
                    {r.symbol}
                    <span className="compact-date">{r.date}</span>
                  </th>
                  <td className="sample-date">{r.date}</td>
                  <td className="sample-close">{yuan(r.closeFen)}</td>
                  <td>{yuan(r.preCloseFen)}</td>
                  <td>{move(r.closeFen, r.preCloseFen)}</td>
                  {[r.openFen, r.highFen, r.lowFen].map((n, i) => (
                    <td key={i}>{yuan(n)}</td>
                  ))}
                  <td>{whole(r.volumeShares)}</td>
                </tr>
                {diff.length > 0 && (
                  <tr>
                    <td colSpan={9} className="day-revised">
                      {diff.join('　')}
                    </td>
                  </tr>
                )}
              </tbody>
            )
          })}
        </table>
      </div>
      <p className="muted">
        涨跌幅按文件前收重算，保留两位小数。前收可能已经除权除息，缺失时不计算。
        {data.summary.format !== 'csv' && '提示中的数据序号按文件原顺序计，不含表头。'}
      </p>
      <p className="muted">{previewState(data)}</p>
      <div className="local-actions">
        <button type="button" className="button" disabled={busy} onClick={close}>
          关闭预览
        </button>
        {data.ticket && (
          <button type="button" className="primary button" disabled={busy} onClick={confirm}>
            确认保存到本机
          </button>
        )}
      </div>
    </section>
  )
}

function Editions({
  editions,
  append,
  active,
  onSelect,
  busy,
}: {
  editions: LocalEdition[]
  append: (rows: LocalEdition[]) => void
  active: number
  onSelect: (id: number) => void
  busy: boolean
}) {
  const [end, finish] = useState(editions.length < 30)
  const older = useJob()
  return (
    <div className="version-picker">
      <select
        aria-label="日线版本"
        value={active}
        disabled={busy || older.busy}
        onChange={e => onSelect(Number(e.target.value))}
      >
        {editions.map(item => (
          <option key={item.id} value={item.id}>
            #{item.id}　{sources[item.summary.source]} · {stamp(item.committed)}
          </option>
        ))}
      </select>
      {!end && (
        <button
          type="button"
          className="link"
          disabled={busy || older.busy}
          onClick={() =>
            void older.run('正在读取早期版本', async () => {
              const more = await window.guanchao.dailyEditions(editions.at(-1)?.id)
              append(editions.concat(more))
              finish(more.length < 30)
            })
          }
        >
          载入更早版本
        </button>
      )}
      {older.status}
    </div>
  )
}

function History({
  editions,
  first,
  code,
}: {
  editions: LocalEdition[]
  first: LocalEdition
  code: string
}) {
  const [data, show] = useState<DailySeries | null>(null)
  const [versions, collect] = useState(editions)
  const [draft, setDraft] = useState(code)
  const [through, cutoff] = useState('')
  const [day, chooseDay] = useState('')
  const [query, filter] = useState('')
  const [pages, setPages] = useState<string[]>([])
  const { busy, run, status } = useJob()
  const current = data?.edition ?? first
  function load(version: number, q = '', symbol?: string, cursors: string[] = [], limit = through) {
    void run('读取本机日线中', async () => {
      const next = await window.guanchao.dailySeries({
        version,
        query: q,
        symbol,
        before: cursors.at(-1) ?? (limit ? afterDay(limit) : undefined),
      })
      show(next)
      filter(q)
      setDraft(q)
      setPages(cursors)
      cutoff(limit)
      chooseDay(limit)
    })
  }
  useEffect(() => load(first.id, code), [first.id, code])
  const points = data?.points ?? []
  return (
    <section className="local-history" aria-label="本机历史日线">
      <div className="local-toolbar">
        <Editions
          editions={versions}
          append={collect}
          active={current.id}
          busy={busy}
          onSelect={id => load(id, data?.symbol ?? query)}
        />
        <form
          onSubmit={e => {
            e.preventDefault()
            load(current.id, draft.trim())
          }}
        >
          <input
            type="search"
            aria-label="本版本代码或简称"
            placeholder="代码或简称"
            maxLength={32}
            disabled={busy}
            value={draft}
            onChange={e => setDraft(e.target.value)}
          />
          <button type="submit" className="button" disabled={busy}>
            <Search size={13} />
            查找
          </button>
        </form>
        {data?.symbol && (
          <select
            aria-label="选择历史证券"
            disabled={busy}
            value={data.symbol}
            onChange={e => load(current.id, query, e.target.value)}
          >
            {data.choices.map(c => (
              <option key={c.symbol} value={c.symbol}>
                {c.name || ''} {c.symbol} · {whole(c.count)} 日
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="date-filter">
        <span>
          {sources[current.summary.source]} · 版本 #{current.id} · 未复权
        </span>
        <form
          onSubmit={e => {
            e.preventDefault()
            load(current.id, query, data?.symbol ?? undefined, [], day)
          }}
        >
          <label>
            截至交易日
            <input
              aria-label="日线截止日期"
              type="date"
              required
              max="9999-12-30"
              min="1990-12-19"
              value={day}
              onChange={e => chooseDay(e.target.value)}
              disabled={busy}
            />
          </label>
          <button className="button" type="submit" disabled={busy || !day}>
            定位
          </button>
          {through && (
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => load(current.id, query, data?.symbol ?? undefined, [], '')}
            >
              回到最新
            </button>
          )}
        </form>
      </div>
      {status}
      {data?.truncated && <p className="muted">当前列出前 60 个结果，输入代码或简称缩小范围。</p>}
      {data && !data.symbol && (
        <p role="status">
          这个来源和版本没有匹配的证券。
          <button className="link" disabled={busy} onClick={() => load(current.id)}>
            查看全部
          </button>
        </p>
      )}
      {data?.symbol && (
        <>
          {through && (
            <p className="muted" role="status">
              仅查到 {through} 为止。
              {!points.length
                ? '所选日期及以前没有日线。'
                : !pages.length && points.at(-1)?.date !== through
                  ? '当天没有记录，已显示此前的最近交易日。'
                  : ''}
            </p>
          )}
          {points.length > 0 && (
            <DailyChart
              key={[current.id, data.symbol, through, pages.at(-1)].join('/')}
              points={points}
              editions={versions}
              current={current}
            />
          )}
          {points.length > 0 && (
            <AsOf
              key={[current.id, data.symbol, points[0]!.date, points.at(-1)!.date].join('/')}
              current={current}
              symbol={data.symbol}
              start={points[0]!.date}
              end={points.at(-1)!.date}
              versions={versions}
            />
          )}
          {(data.more || pages.length > 0) && (
            <div className="local-actions">
              <button
                className="link"
                disabled={busy || !data.more}
                onClick={() => load(current.id, query, data.symbol!, [...pages, points[0]!.date])}
              >
                更早交易日
              </button>
              <span>第 {pages.length + 1} 页 · 每页至多 240 日</span>
              <button
                className="link"
                disabled={busy || !pages.length}
                onClick={() => load(current.id, query, data.symbol!, pages.slice(0, -1))}
              >
                较新交易日
              </button>
            </div>
          )}
        </>
      )}
      <details className="local-source">
        <summary>截至版本 #{current.id} 的同来源记录　·　查看本次导入</summary>
        <FileNote summary={current.summary} />
      </details>
    </section>
  )
}

function Files({ code }: { code: string }) {
  const upload = useRef<HTMLInputElement>(null)
  const mounted = useRef(true)
  const token = useRef<string | null>(null)
  const [editions, record] = useState<LocalEdition[]>([])
  const [draft, preview] = useState<ImportPreview | null>(null)
  const [tip, inform] = useState('')
  const { busy, run, status } = useJob()
  useEffect(() => {
    mounted.current = true
    void run('正在读取本机版本', async () => record(await window.guanchao.dailyEditions()))
    return () => {
      mounted.current = false
      release(token.current)
    }
  }, [])
  function close() {
    release(token.current)
    token.current = null
    preview(null)
  }
  function choose(file: File) {
    void run('只在本机核对文件', async () => {
      close()
      inform('')
      if (!file.size || file.size > 4194304) throw new Error('请选择非空且不超过 4 MiB 的文件')
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (!mounted.current) return
      const next = await window.guanchao.dailyPreview(bytes)
      if (!mounted.current) {
        release(next.ticket)
        return
      }
      token.current = next.ticket
      preview(next)
    })
  }
  function commit() {
    const ticket = draft?.ticket
    if (!draft || !ticket) return
    void run('正在保存本机版本', async () => {
      const entry = await window.guanchao.dailyCommit({ ticket, fileSha: draft.summary.fileSha })
      token.current = null
      preview(null)
      inform(
        '已保存版本 #' +
          entry.id +
          ' · 新增 ' +
          whole(entry.summary.added) +
          ' 条，更正 ' +
          whole(entry.summary.changed) +
          ' 条',
      )
      record([entry, ...editions].slice(0, 30))
    })
  }
  return (
    <div>
      <div className="local-banner">
        <div>
          <strong>本机历史日线</strong>
          <p className="muted">仅使用你有权查看的未复权文件。与演示库分开，不外发给模型。</p>
        </div>
        <input
          hidden
          ref={upload}
          type="file"
          accept=".csv,.json"
          aria-label="选择历史日线文件"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) choose(file)
          }}
        />
        <button
          type="button"
          disabled={busy}
          className={'button ' + (!draft ? 'primary' : '')}
          onClick={() => upload.current?.click()}
        >
          <FileUp size={15} />
          {draft ? '重新选择' : '选择文件'}
        </button>
      </div>
      {status}
      {tip && (
        <div className="local-info" role="status">
          {tip}
        </div>
      )}
      {code && !busy && !editions.length && !draft && (
        <p role="status">正在查找 {code}。本机还没有日线版本，请先选择文件并核对。</p>
      )}
      {draft ? (
        <Preview data={draft} confirm={commit} close={close} busy={busy} />
      ) : editions[0] ? (
        <History key={editions[0].id} first={editions[0]} editions={editions} code={code} />
      ) : null}
      <details className="local-guide" open={!editions.length && !draft}>
        <summary>支持的文件和单位　·　4 MiB 以内，最多 20,000 行</summary>
        <p>
          可以选择 Tushare daily 的 CSV 或 JSON 响应、BaoStock 的日线 CSV，或使用下面的规范 CSV 表头。
        </p>
        <code>
          exchange,code,name,trade_date,open,high,low,close,volume_shares,amount_yuan,pre_close,adjustment
        </code>
        <p>
          规范文件的价格和金额用元，成交量用股，证券代码保留六位。未复权填 raw，缺少 adjustment
          列时仅可预览。Tushare 的手和千元自动换算，BaoStock 只接受 adjustflag 为 3 的数据。
        </p>
        <p className="muted">
          文件可用 UTF-8 或
          GB18030。请先移除账号、密钥等信息。本机只保留确认过的记录与核对摘要，按来源和版本查看。导入时间与历史交易日分别记录。
        </p>
      </details>
    </div>
  )
}

function Probe() {
  const [mode, method] = useState<LocalProbe['mode']>('extract')
  const locate = mode === 'locate'
  const aliases = mode === 'aliases'
  const [protocol, select] = useState<ProbeCommand['protocol']>('llamacpp')
  const [port, changePort] = useState('18090')
  const [model, changeModel] = useState('stock-local')
  const [report, setReport] = useState<LocalProbe | null>(null)
  const { busy, run, status } = useJob()
  const ollama = protocol === 'ollama'
  return (
    <div className="probe-panel">
      <div className="local-banner">
        <div>
          <strong>本机模型核验</strong>
          <p className="muted">用同一份虚构财报的两个版本，分别检查金额抄录或原文定位。</p>
        </div>
        <ShieldCheck aria-hidden size={23} />
      </div>
      <form
        onSubmit={e => {
          e.preventDefault()
          setReport(null)
          void run('正在确认本机模型并逐版核对，关闭窗口不会中止已发出的核验', async () => {
            setReport(
              await window.guanchao.localProbe({
                protocol,
                mode,
                model: model.trim(),
                port: Number(port),
                enabled: true,
              }),
            )
          })
        }}
      >
        <fieldset disabled={busy}>
          <legend className="sr-only">选择本机推理服务</legend>
          <Segmented
            label="本机模型协议"
            options={engines}
            value={protocol}
            onChange={next => {
              select(next)
              changePort(next === 'llamacpp' ? '18090' : '11434')
              changeModel(next === 'llamacpp' ? 'stock-local' : 'stock-local:latest')
              setReport(null)
            }}
          />
          <div className="probe-line">
            <label>
              127.0.0.1
              <input
                aria-label="本机端口"
                required
                type="number"
                min="1024"
                max="65535"
                value={port}
                onChange={e => {
                  changePort(e.target.value)
                  setReport(null)
                }}
              />
            </label>
            <label>
              模型名
              <input
                aria-label="本机模型名"
                required
                maxLength={128}
                autoCapitalize="none"
                spellCheck={false}
                autoComplete="off"
                value={model}
                onChange={e => {
                  changeModel(e.target.value)
                  setReport(null)
                }}
              />
            </label>
          </div>
          <p className="muted">
            {ollama
              ? '请先以 OLLAMA_NO_CLOUD=1 运行 Ollama，模型名需包含本机标签。'
              : '请先以离线模式启动只加载一个模型的 llama-server，填写其别名。'}{' '}
            仅连接你信任的本机服务。
          </p>
          <div className="probe-mode">
            <Segmented
              label="核验任务"
              value={mode}
              options={[
                ['extract', '抄录金额'],
                ['locate', '定位原文'],
                ['aliases', '全称辨认'],
              ]}
              onChange={value => {
                method(value)
                setReport(null)
              }}
            />
            <p className="muted">
              {aliases
                ? '只发送两份虚构目录、来源、时间和单位，给出归母净利润的全称提示。需要区分本期、上年同期和扣非口径。答错行号即停止。'
                : locate
                  ? '只给模型行名、来源、时间和单位。模型从四行中选出本期归母净利润，观潮按行号读取原始金额。'
                  : '模型读取虚构的整数分值并逐位抄录。观潮核对来源、单位、版本和金额。'}
            </p>
          </div>
          <div className="local-actions">
            <button type="submit" className="primary button">
              核验两版财报
            </button>
            <span className="muted">仅本次运行，不下载模型或启用自动研究</span>
          </div>
        </fieldset>
      </form>
      {status}
      {report && (
        <section role="status" className="probe-result">
          <h3>
            <ShieldCheck size={17} />{' '}
            {report.mode === 'aliases'
              ? '两版全称辨认正确'
              : report.mode === 'locate'
                ? '两版原文定位正确'
                : '两版金额核对一致'}
          </h3>
          <p className="muted">
            {report.mode !== 'extract' && '金额由观潮从原文读取　·　'}
            {report.model}　·　用时 {(report.elapsed_ms / 1000).toFixed(2)} 秒
          </p>
          {report.mode === 'aliases' && (
            <p className="muted">
              两条金额均按已核准的行号在本机取回。只验证这两份固定样例，未读取个人文件。
            </p>
          )}
          {report.receipts.map(r => (
            <div className="probe-row" key={r.revision}>
              <span>
                {r.revision === 1 ? '初次披露' : '更正披露'}
                {r.row ? ' · ' + r.row : ''}
                {r.label && <small className="probe-field">{r.label}</small>}
              </span>
              <b>{yuan(r.value_fen)} 元</b>
              <span>
                输入 {whole(r.input_tokens)} / 输出 {whole(r.output_tokens)} tokens
              </span>
              <span>{whole(r.elapsed_ms)} ms</span>
            </div>
          ))}
        </section>
      )}
      <details className="local-guide">
        <summary>本次核验会使用什么数据</summary>
        <p>
          固定样本的初版为 1,234.00 元，更正版为 1,056.00
          元。后台对照版本、证据和原始分值逐一检查。有一份不符，即不接受整组结果。
        </p>
        <p>不发送自选、历史日线、个人文件或凭据。结果只在此显示，不能据此认定模型适合真实投研。</p>
      </details>
    </div>
  )
}

export type LocalMode = (typeof modes)[number][0]
export default function LocalPanel({ code, initial }: { code: string; initial: LocalMode }) {
  const [mode, choose] = useState<LocalMode>(initial)
  return (
    <div className="local-panel">
      <div className="local-nav">
        <Segmented label="本机接入方式" options={modes} value={mode} onChange={choose} />
        <span>
          <HardDrive size={14} /> 仅本机
        </span>
      </div>
      {mode === 'day' ? (
        <Files code={code} />
      ) : mode === 'files' ? (
        <FileCheck />
      ) : mode === 'income' ? (
        <IncomeCheck />
      ) : (
        <Probe />
      )}
    </div>
  )
}
