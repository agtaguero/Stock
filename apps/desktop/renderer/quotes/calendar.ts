import { publishedQuoteYear, quoteSession, shanghaiStamp } from '@stock/contracts'

// These are calendar labels. Compare dates in Shanghai, never the device's
// local timezone or the time at which the HTTP response finished.
export function adjacent(today: string, step: 1 | -1) {
  let date = Date.parse(today)
  for (let i = 0; i < 16; i++) {
    date += step * 86_400_000
    const day = new Date(date).toISOString().slice(0, 10)
    if (!publishedQuoteYear(day)) break
    if (quoteSession(day)) return day
  }
  return null
}

export function sessionHint(last: string, checkedAt: number, now: number) {
  const today = shanghaiStamp(now).slice(0, 10)
  const isToday = last === today
  const clockOK = now >= checkedAt && last <= today
  const covered = clockOK && publishedQuoteYear(today)
  const previous = covered ? adjacent(today, -1) : null
  const next = covered ? adjacent(today, 1) : null
  const closed = covered && quoteSession(today) === false
  const plan = !clockOK
    ? '时钟待核，暂停判断'
    : !covered
      ? '超出已核对的日历范围'
      : closed
        ? '计划休市'
        : '计划开市，实时状态待核'

  let notice = ''
  if (!isToday) {
    notice = '非今日行情。'
    if (!covered) {
      notice += plan + '。'
    } else {
      if (closed) notice += '今日计划休市。'
      if (last === previous) {
        notice += '返回的是上一计划开市日的记录。'
      } else if (previous && last < previous) {
        notice += '行情早于上一计划开市日（' + previous + '），原因待核。'
      }
      if (closed && next) notice += '下一计划开市日为 ' + next + '。'
      if (!closed) notice += '今日计划开市，尚未收到今日记录。'
    }
  }
  return {
    isToday,
    notice,
    today: today + ' · ' + plan,
    next: next ?? (clockOK ? '超出已核对的日历范围' : '时钟待核'),
  }
}
