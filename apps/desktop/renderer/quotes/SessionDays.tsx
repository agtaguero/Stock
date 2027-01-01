import { useLayoutEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { ends, nearby, planned, shiftDay, threeWeeks } from './sessionPlan'
import { useFreshDetails } from './useFreshDetails'
import './session-days.css'

const labels = ['一', '二', '三', '四', '五', '六', '日']
const describe = (d: string) => (planned(d) === null ? '范围外' : planned(d) ? '计划开市' : '计划休市')
const edge = (d: string, step: -1 | 1) => nearby(d, step) ?? '范围外'

function Weeks({ today, dates }: { today: string; dates: string[] }) {
  const [center, change] = useState(today)
  const [picked, pick] = useState(today)
  const group = useRef<HTMLDivElement>(null)
  const cursor = useRef(false)
  const days = threeWeeks(center)
  const flags = ends(picked)
  const cutoffs = [
    flags.week && '本周',
    flags.month && '本月',
    flags.quarter && '本季',
    flags.year && '本年',
  ].filter(Boolean)
  const count = dates.filter(d => d === picked).length
  const valid = (day: string) => planned(day) !== null
  useLayoutEffect(() => {
    if (cursor.current) {
      cursor.current = false
      group.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    }
  }, [picked])
  function select(day: string, focus = false) {
    if (!valid(day) || day === picked) return
    cursor.current = focus
    if (!days.includes(day)) change(day)
    pick(day)
  }
  function week(step: number) {
    const next = shiftDay(center, 7 * step)
    if (!valid(next)) return
    change(next)
    const target = shiftDay(picked, 7 * step)
    pick(valid(target) ? target : next)
  }
  return (
    <section aria-label="沪深开市安排" className="ss-detail">
      <div className="ss-tools">
        <b>
          {days[0]} 至 {days[20]}
        </b>
        <div>
          <button
            type="button"
            aria-label="前移一周"
            disabled={!valid(shiftDay(center, -7))}
            onClick={() => week(-1)}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            onClick={() => {
              change(today)
              pick(today)
            }}
          >
            今天
          </button>
          <button
            type="button"
            aria-label="后移一周"
            disabled={!valid(shiftDay(center, 7))}
            onClick={() => week(1)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
      <div className="ss-matrix" role="group" aria-label="三周日历" ref={group}>
        {labels.map(l => (
          <span key={l} aria-hidden>
            {l}
          </span>
        ))}
        {days.map((d, i) => {
          const isToday = d === today
          const rows = dates.filter(s => s === d).length
          const name =
            d +
            ' 星期' +
            labels[i % 7] +
            ' ' +
            describe(d) +
            (isToday ? ' 今天' : '') +
            (rows ? ' 本页 ' + rows + ' 只最新记录日' : '')
          return (
            <button
              key={d}
              type="button"
              aria-label={name}
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={picked === d}
              data-open={planned(d) === true}
              disabled={!valid(d)}
              tabIndex={picked === d ? 0 : -1}
              onClick={() => select(d)}
              onKeyDown={e => {
                const move: Record<string, number> = {
                  ArrowLeft: -1,
                  ArrowRight: 1,
                  ArrowUp: -7,
                  ArrowDown: 7,
                  Home: -(i % 7),
                  End: 6 - (i % 7),
                }
                if (e.metaKey || e.ctrlKey || e.altKey || !Object.hasOwn(move, e.key)) return
                e.preventDefault()
                let to = shiftDay(d, move[e.key])
                if (!valid(to) && (e.key === 'Home' || e.key === 'End')) {
                  const row = days.slice(i - (i % 7), i - (i % 7) + 7).filter(valid)
                  to = e.key === 'Home' ? row[0] : row[row.length - 1]
                }
                select(to, true)
              }}
            >
              <b>{d.slice(5).replace('-', '/')}</b>
              <small>
                {isToday ? '今 · ' : ''}
                {planned(d) === null ? '—' : planned(d) ? '开' : '休'}
              </small>
              {rows > 0 && <i aria-hidden />}
            </button>
          )
        })}
      </div>
      <div className="ss-read" aria-live="polite">
        <b>
          {picked} · {describe(picked)}
        </b>
        {cutoffs.length > 0 && <span>{cutoffs.join('、')}最后一个计划开市日</span>}
        {flags.open && flags.week === null && <span>下个开市日超出日历范围，期末标记待核。</span>}
        <span>
          前一开市日 {edge(picked, -1)} · 后一开市日 {edge(picked, 1)}
        </span>
        {dates.length > 0 && (
          <span>
            {count > 0
              ? '本页 ' + count + ' 只的最新行情记录在这一天。'
              : '本页没有最新记录落在这一天的股票。'}
          </span>
        )}
      </div>
      <p>
        按沪深交易所公布的 2025 至 2027 年安排。周末和休市日标「休」。
        {dates.length > 0 ? '圆点表示本页股票最新记录的日期。' : ''}
        日历不能确认实时开市或个股停牌。方向键选日。
      </p>
    </section>
  )
}

export default function SessionDays({ today, dates }: { today: string; dates: string[] }) {
  const visit = useFreshDetails()
  const known = planned(today) !== null
  if (!known) return <p>北京日期 {today} · 超出 2025 至 2027 年开市日历范围。</p>
  return (
    <details className="ss-calendar" open={visit.open} onToggle={visit.onToggle}>
      <summary onClick={visit.onClick}>
        <span>
          <CalendarDays size={16} aria-hidden /> 北京 {today} · {describe(today)}
        </span>
        <span>前一开市日 {edge(today, -1)}</span>
        <span>下一开市日 {edge(today, 1)}</span>
        <ChevronDown aria-hidden size={15} />
      </summary>
      {visit.open && <Weeks key={today + '-' + visit.generation} today={today} dates={dates} />}
    </details>
  )
}
