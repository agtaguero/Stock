import { useState } from 'react'
import { Calculator, Eraser } from 'lucide-react'
import { Segmented } from '@stock/ui'
import {
  accounts,
  calculate,
  empty,
  expenseFields,
  illustration,
  type Field,
  type State,
} from './projectLedger'
import './project-cost.css'

const amountFormat = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
function value(fen: number | null, signed = false) {
  if (fen === null) return '—'
  return (fen < 0 ? '−' : signed && fen > 0 ? '+' : '') + amountFormat.format(Math.abs(fen) / 100)
}
const blank = (): State => ({ amounts: empty, sameBasis: false, noFlow: false })

function Comparison({ data, manual }: { data: typeof illustration; manual: boolean }) {
  return (
    <section className="project-outcome" aria-label="按账户独立对照">
      <div className="project-kpis">
        <div>
          <span>期初本金</span>
          <b>{value(data.capital)}</b>
        </div>
        <div>
          <span>同风险基准损益</span>
          <b>{value(data.benchmark, true)}</b>
        </div>
        <div>
          <span>项目新增开销</span>
          <b>{value(data.additional)}</b>
        </div>
        {manual && (
          <div>
            <span>已有订阅 · 不再扣</span>
            <b>{value(data.existing)}</b>
          </div>
        )}
      </div>
      <ul aria-live="polite" aria-atomic>
        {accounts.map(([key, label]) => {
          const row = data[key]
          return (
            <li
              key={key}
              data-highlight={(key === 'delay' && !manual) || (manual && key === 'personal')}
            >
              <div>
                <b>{label}</b>
                {key === 'personal' && row.net === null && <small>待核</small>}
              </div>
              <div>
                <span>扣费后损益</span>
                <b>{value(row.net, true)}</b>
              </div>
              <div>
                <span>相对基准</span>
                <b>{value(row.gap, true)}</b>
              </div>
              <div>
                <span>{key === 'personal' ? '个人' : '模拟'}净增量</span>
                <strong>{value(row.increment, true)}</strong>
              </div>
            </li>
          )
        })}
      </ul>
      <p>每行独立扣一次新增开销。三种口径不能相加。横线表示缺项或条件尚未确认。</p>
    </section>
  )
}

export default function ProjectCost({ readOnly = false }: { readOnly?: boolean }) {
  const [source, setSource] = useState<'example' | 'manual'>('example')
  const [state, setState] = useState(blank)
  const { report, invalid, comparable } = calculate(state)
  const manual = source === 'manual' && !readOnly
  function input(key: Field, label: string) {
    return (
      <label className="project-field" key={key}>
        <span>{label}</span>
        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid.includes(key)}
          value={state.amounts[key]}
          onChange={e => {
            const text = e.target.value
            setState(old => ({ ...old, amounts: { ...old.amounts, [key]: text } }))
          }}
        />
      </label>
    )
  }
  return (
    <section className="project-cost" aria-label="项目开销试算">
      <header>
        <h4>
          <Calculator size={16} aria-hidden /> 从扣费后损益到项目净增量（元）
        </h4>
        {!readOnly && (
          <Segmented
            label="开销数据"
            value={source}
            onChange={next => {
              if (next !== source) {
                setState(blank())
                setSource(next)
              }
            }}
            options={[
              ['example', '20 万元算例'],
              ['manual', '本机自填'],
            ]}
          />
        )}
      </header>
      {manual ? (
        <div className="project-grid">
          <div>
            <div className="project-clear">
              <strong>同一期间，按元填到分</strong>
              <button type="button" className="link" onClick={() => setState(blank())}>
                <Eraser size={14} aria-hidden /> 清空输入
              </button>
            </div>
            <p>
              损益已扣交易成本，亏损填负数。无费用填
              0，未核实留空。只在此页计算，切换页面即清空。请勿填写账号或身份信息。
            </p>
            <fieldset>
              <legend>同本金与扣费后损益</legend>
              {input('capital', '期初本金')}
              {input('benchmark', '基准损益')}
              {input('team', '团队模拟损益')}
              {input('delay', '延迟对照损益')}
              {input('personal', '本人自记损益')}
            </fieldset>
            <fieldset>
              <legend>项目开销 · 同一笔只填一次</legend>
              {expenseFields.map(([key, name]) => input(key, name + '新增'))}
              {input('existing', '已有固定订阅')}
            </fieldset>
            {invalid.length > 0 && (
              <p role="alert">
                请核对标出的金额。整数最多 10 位，小数最多 2 位，不加千位逗号。本金须大于
                0，开销非负，亏损不超过本金。
              </p>
            )}
            <label className="project-confirm">
              <input
                type="checkbox"
                checked={state.sameBasis}
                onChange={e => setState({ ...state, sameBasis: e.target.checked })}
              />
              同本金、同期间，使用事先选定的同风险基准
            </label>
            <label className="project-confirm">
              <input
                type="checkbox"
                checked={state.noFlow}
                onChange={e => setState({ ...state, noFlow: e.target.checked })}
              />
              期间没有外部资金转入或转出
            </label>
          </div>
          <div>
            <Comparison data={report} manual />
            {!comparable ? (
              <p role="status">请核对本金、基准和两项比较条件。涉及外部资金流时不适用此简式。</p>
            ) : report.additional === null ? (
              <p role="status">请核对四项新增开销。未核实前只列相对基准，不算净增量。</p>
            ) : report.personal.net === null ? (
              <p role="status">未核实本人记录，个人净增量留空。</p>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          <p>
            虚构的同一期间，无外部资金流。独立于月报的 10 万元原账户和 B-SIX 研究。本人没有提供记录。
          </p>
          <Comparison data={illustration} manual={false} />
          <div className="project-equation">
            <b>为什么延迟对照是负数？</b>
            <span>6,000 − 5,000 − 1,500 = −500 元</span>
            <p>延迟对照比基准多赚 1,000 元，低于新增开销。已有固定订阅不重复扣除。</p>
          </div>
        </>
      )}
      <p className="project-note">
        项目净增量等于扣费后损益减去同风险基准损益，再减去项目新增开销。差额无法单独证明 AI
        的贡献。这里不连接券商、不发送数据，也不修改任何账户。
      </p>
    </section>
  )
}
