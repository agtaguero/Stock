import { Fragment, useMemo, useRef, useState } from 'react'
import { Sheet } from '@stock/ui'
import { clock } from './backgroundLedger'
import { emailTimes, phoneTimes, methods, minutes, type Mark } from './backgroundOrder'
import { price, difference } from './formatting'
import { channelNames, decisions, delayGrid, nextCell, type DelayCell } from './delayGrid'
import './quick-delay.css'

function ClockChoice({
  name,
  choices,
  value,
  update,
  first = false,
}: {
  name: string
  choices: readonly Mark[]
  value: Mark
  update: (n: Mark) => void
  first?: boolean
}) {
  return (
    <label>
      {name}获证
      <select
        aria-label={name + '获证时刻'}
        value={value}
        data-first={first ? '' : undefined}
        onChange={e => {
          const mark = choices.find(t => String(t) === e.target.value)
          if (mark !== undefined) update(mark)
        }}
      >
        {choices.map(n => (
          <option key={n} value={n}>
            {n === 'none' ? '未证实' : clock(n)}
          </option>
        ))}
      </select>
    </label>
  )
}

const stamp = (t: number | null) => (t === null ? '—' : clock(t))
function QuoteDetail({ cell }: { cell: DelayCell }) {
  const via =
    cell.via.length === 2
      ? '手机与邮件同秒'
      : cell.via[0] === 'phone'
        ? '手机'
        : cell.via[0] === 'email'
          ? '邮件'
          : '无合格凭证'
  return (
    <section className="qd-detail" aria-label="起算与候选依据">
      <div role="status" aria-atomic="true">
        <b>
          {channelNames[cell.method]} · 等 {cell.wait} 分钟
        </b>
        <h3>
          {cell.price === null ? cell.label : price(cell.price) + ' 元 · ' + stamp(cell.at) + ' 可见'}
        </h3>
        <p>
          {cell.start === null
            ? '不使用发送、受理时间或另一路的回执。'
            : via + ' · ' + clock(cell.start) + ' 起算。'}
          {cell.delta !== null
            ? '相对原始卖一每股 ' + difference(cell.delta) + ' 元。'
            : cell.start !== null && cell.start < 1500
              ? '到撤销时仍没有合格卖一。'
              : cell.start !== null
                ? '委托在 09:55:00 已撤销。'
                : ''}
        </p>
      </div>
      {cell.gates.length > 0 && (
        <ul className="qd-gates">
          {cell.gates.map(g => (
            <li key={g.channel}>
              <b>
                {g.channel === 'phone' ? '手机' : '邮件'} · {clock(g.ready)}
              </b>
              <span>
                等到 {clock(g.waited)} · 获证 {clock(g.known)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="qd-hint">
        每路等到送达后的指定时长，且已取得凭证。两路合看时取各自起算时间中较早的一个。
      </p>
    </section>
  )
}

export default function QuickDelay({ close }: { close: () => void }) {
  const [phone, setPhone] = useState<Mark>(10)
  const [email, setEmail] = useState<Mark>(40)
  const [index, choose] = useState(0)
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const { team, cells } = useMemo(() => delayGrid(phone, email), [phone, email])
  const cell = cells[index]!
  function focus(i: number) {
    choose(i)
    refs.current[i]?.focus({ preventScroll: true })
    refs.current[i]?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <Sheet title="B 队提醒延迟" className="delay-quick" onClose={close}>
      <div className="qd-top">
        <b>模拟 · B-TEST 1.0</b>
        <span>2025-12-30 · 上海时间</span>
        <span>虚构买入 · 不发送，不交易</span>
      </div>
      <p>
        09:30:00 生效，限价 20.50 元，09:55:00 撤销。原始候选卖一{' '}
        <strong>
          {stamp(team.at)} · {price(team.price)} 元
        </strong>
        。以下只比较报价，不代表成交。
      </p>
      <div className="qd-settings">
        <ClockChoice first name="手机" choices={phoneTimes} value={phone} update={setPhone} />
        <ClockChoice name="邮件" choices={emailTimes} value={email} update={setEmail} />
        <button
          className="button"
          type="button"
          onClick={() => {
            setPhone(10)
            setEmail(40)
            choose(0)
          }}
        >
          恢复样例
        </button>
      </div>
      <p className="qd-hint">
        送达设定为手机 09:30:10、邮件
        09:30:40。获证是后台拿到该路送达凭证的时刻。选「未证实」后那一路不参与起算。
      </p>
      <div className="qd-layout">
        <div className="qd-matrix" role="group" aria-label="四档等待与三种收件方式">
          <span>等待</span>
          {methods.map(k => (
            <b key={k}>{channelNames[k]}</b>
          ))}
          {minutes.map((wait, r) => (
            <Fragment key={wait}>
              <span>{wait} 分</span>
              {methods.map((method, c) => {
                const i = r * methods.length + c
                const row = cells[i]!
                const label = channelNames[method] + '等 ' + wait + ' 分钟'
                return (
                  <button
                    type="button"
                    key={method}
                    ref={el => {
                      refs.current[i] = el
                    }}
                    aria-label={
                      label +
                      '，' +
                      (row.price === null
                        ? row.label
                        : price(row.price) + ' 元，' + stamp(row.at) + ' 可见')
                    }
                    aria-pressed={index === i}
                    tabIndex={index === i ? 0 : -1}
                    onClick={() => choose(i)}
                    onKeyDown={e => {
                      if (e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey) return
                      const n = nextCell(i, e.key)
                      if (n === null) return
                      e.preventDefault()
                      focus(n)
                    }}
                  >
                    {row.price === null ? (
                      <span>{row.label}</span>
                    ) : (
                      <>
                        <strong>{price(row.price)}</strong>
                        <small>{stamp(row.at)}</small>
                      </>
                    )}
                  </button>
                )
              })}
            </Fragment>
          ))}
        </div>
        <QuoteDetail cell={cell} />
      </div>
      <p className="qd-hint">点击一格或按方向键切换。金额单位为元，格内时间是卖一首次可见时刻。</p>
      <details className="qd-tape">
        <summary>
          逐条核对 10 条报价 · {channelNames[cell.method]}等 {cell.wait} 分钟
        </summary>
        <p className="qd-hint">
          只选事件晚于起算、撤销前可见、可交易且不超限价的第一条报价。按可见顺序查看，不回头挑最低价。
        </p>
        <div className="qd-print qd-head">
          <span>事件</span>
          <span>可见</span>
          <span>卖一</span>
          <span>判定</span>
        </div>
        <ol>
          {cell.review.map(q => (
            <li className="qd-print" key={q.event} data-reason={q.reason}>
              <span>{clock(q.event)}</span>
              <span>{clock(q.visible)}</span>
              <b>{price(q.price)}</b>
              <span>{decisions[q.reason]}</span>
            </li>
          ))}
        </ol>
      </details>
    </Sheet>
  )
}
