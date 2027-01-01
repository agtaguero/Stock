import { capitals, modes, waits, type Mode, type Principal, type Wait } from './cohortLedger'
import {
  signals,
  experiment,
  patterns,
  patternsCN,
  policiesCN,
  over,
  type Pattern,
  type Policy,
  type CapRun,
} from './quarterCap'
import {
  box,
  button,
  choice,
  details,
  el,
  field,
  paragraph,
  pct,
  peakLabel,
  positionLabel,
  title,
  yen,
} from './quarterElements'
import { timeline } from './quarterPlot'
import type { Entry } from './cohortInput'

const channel = { both: '两路最早可用', phone: '仅手机', email: '仅邮件' }

function notes(plans: Entry[], account: CapRun, date: string) {
  const end = account.statement.rows.find(r => r.date === date)
  if (!end) return []
  const close = '收盘持仓占比 ' + positionLabel(end.holding!, end.equity!) + '。'
  const i = plans.findIndex(p => p.day === date)
  if (i < 0) return ['当天没有计划，沿用已有股数，按当日收盘重新估值。', close]
  const order = account.rows[i],
    plan = plans[i]
  const lines: string[] = []
  const check = account.checks.find(c => c.id === plan.id)
  if (check) {
    const c = check
    lines.push(
      '买前持有 ' +
        c.held +
        ' 股，现金 ' +
        yen(c.cash) +
        ' 元。限价 ' +
        yen(c.limit) +
        ' 元，按 ' +
        yen(c.mark) +
        ' 元估值。',
    )
    if (c.requested) {
      lines.push(
        '原可买 ' +
          c.requested +
          ' 股，检查后 ' +
          c.allowed +
          ' 股。按原量预计占比 ' +
          positionLabel(c.proposedHolding, c.proposedHolding + c.proposedCash) +
          '。',
      )
      if (c.allowed && c.allowed !== c.requested)
        lines.push(
          '减量后预计占比 ' + positionLabel(c.finalHolding, c.finalHolding + c.finalCash) + '。',
        )
    }
  } else if (plan.side === 'buy') lines.push('买入条件未满足，未进入买前检查。')
  else lines.push('卖出计划按本账户可卖股数处理，买前检查不拦截卖出。')
  if (order.ordered)
    lines.push(
      '模拟委托 ' +
        order.ordered +
        ' 股，成交 ' +
        order.filled +
        ' 股，撤销 ' +
        order.cancelled +
        ' 股。',
    )
  else
    lines.push(
      order.status === 'blocked' ? '本次不增加持仓。未提交的股数不记撤销。' : '本次未提交模拟委托。',
    )
  return [...lines, close]
}

export function mountCheck(host: HTMLElement, start: Principal, route: Mode) {
  let principal = start,
    mode = route,
    wait: Wait = 30,
    pattern: Pattern = 'B',
    policy: Policy = 'trim'
  let clear = () => {}
  const channels = choice(
    '接收渠道',
    modes,
    mode,
    m => channel[m],
    value => {
      mode = value
      update()
    },
  )
  const controls = box(
    'controls',
    choice(
      '买卖计划',
      patterns,
      pattern,
      p => patternsCN[p],
      value => {
        pattern = value
        update()
      },
    ),
    choice(
      '检查本金',
      capitals,
      principal,
      x => x / 10000 + ' 万元',
      value => {
        principal = value
        update()
      },
    ),
    choice(
      '提醒后等待',
      waits,
      wait,
      t => (t ? t + ' 分钟' : '原计划即时'),
      value => {
        wait = value
        channels.hidden = !wait
        update()
      },
    ),
    channels,
  )
  const overview = box('cap-options')
  overview.setAttribute('role', 'group')
  overview.setAttribute('aria-label', '四种买入处理')
  const area = box('pairing')
  const desc = paragraph('')
  const head = box(
    'head',
    title('买入前，已有仓位还能加多少？'),
    el('span', 'sub', '收盘持仓峰值 · 竖线为 35% 上限'),
  )
  host.replaceChildren(
    head,
    desc,
    controls,
    overview,
    area,
    details(
      '为什么买入前检查了，收盘仍会超限？',
      paragraph(
        '每笔先按期初本金的 15% 和可用现金计算整手数，计入费用。买入前用已知限价或价格区间上沿给持仓估值，超过 35% 时可以整笔不买，或减少到允许的最大整手。只查收盘时不改变申请股数。',
      ),
      paragraph(
        '收盘前价格仍可能变化。每个交易日按实际持股和当日收盘估值，包括没有计划的日子。已有持仓超限时不强制卖出。每个账户独立核对卖出受阻、余额、费用和隔日可卖。',
      ),
      paragraph(
        '这项对照沿用原始消息，减量或拦截不会改变后续通知。不同处理的风险和成交覆盖不同，不计算净增量或作业绩排名。所有金额均为虚构的元。',
      ),
    ),
  )
  function update() {
    clear()
    desc.textContent =
      'Q-CAP / 1　' +
      {
        B: '每四天的第 1 天买、第 3 天卖。',
        buys: '每六天的前 3 天买、第 5 天卖。',
        sells: '每七天的第 2、4 天买，第 1、5、6 天卖。',
      }[pattern] +
      '按开市日推算。选择一种处理，逐日核对同一组计划。'
    const plans = signals(pattern)
    const data = experiment(plans, principal, mode, wait)
    const days = data[0].statement.rows.map(r => r.date)
    let day: string | null = null
    function show() {
      clear()
      const r = data.find(x => x.policy === policy)!
      const s = r.summary
      const events = r.checks
        .filter(c => c.requested && over(c.proposedCash, c.proposedHolding))
        .map(c => plans.find(p => p.id === c.id)!.day)
      if (!day) day = events[0] ?? s.breach ?? plans[0].day
      let jump: HTMLSelectElement | null = null
      const chart = timeline(days, r.statement, undefined, day, d => {
        day = d
        if (jump) jump.value = events.includes(d) ? d : ''
        return notes(plans, r, d)
      })
      clear = chart.clear
      const body = box(
        'outcome',
        title(policiesCN[policy]),
        box(
          'metrics',
          field('拦截 / 减量', r.blocked + ' / ' + r.trimmed + ' 笔'),
          field('委托未成交', r.unfilled + ' 笔'),
          field('扣费损益', yen(s.pnl, true)),
          field('最大回撤', pct(s.drawdown)),
        ),
      )
      const why = s.breach ? r.statement.rows.find(x => x.date === s.breach) : undefined
      body.append(
        why
          ? paragraph(
              why.date + ' 首次超限。收盘占比 ' + positionLabel(why.holding!, why.equity!) + '。',
              'warning',
            )
          : paragraph('61 个开市日的收盘持仓均未超过 35%。'),
      )
      const seek = box('controls')
      if (events.length) {
        const picker = choice(
          '原量超限日',
          ['', ...events],
          events.includes(day) ? day : '',
          v => v || '选择日期',
          v => {
            if (v) chart.go(v)
          },
        )
        jump = picker.querySelector('select')!
        jump.options[0].disabled = true
        seek.append(picker)
      }
      if (s.breach) seek.append(button('首次收盘超限', () => chart.go(s.breach!)))
      if (seek.children.length) body.append(seek)
      area.replaceChildren(body, chart.root)
      for (const control of overview.querySelectorAll('button'))
        control.setAttribute('aria-pressed', String(control.dataset.policy === policy))
    }
    overview.replaceChildren(
      ...data.map(r => {
        const control = button(
          '',
          () => {
            policy = r.policy
            show()
          },
          'cap-option',
        )
        control.dataset.policy = r.policy
        const bar = el('progress')
        bar.setAttribute('aria-hidden', 'true')
        bar.max = 10000
        bar.value = r.summary.exposure!
        control.append(
          el('b', '', policiesCN[r.policy]),
          el('span', 'cap-peak', peakLabel(r.summary)),
          box('cap-gauge', bar),
          el('span', 'sub', '超限 ' + r.daysOver + ' 天'),
          el('span', 'sub', '成交 ' + r.summary.covered + ' / ' + r.summary.plans),
        )
        return control
      }),
    )
    show()
  }
  update()
  return () => clear()
}
