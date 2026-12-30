import {
  cap,
  dayFields,
  extraSlots,
  fields,
  marketCode,
  minuteFields,
  readDay,
  readRows,
  requireValue,
  total,
  valueKeys,
} from '../bars.mjs'

function analyse(text, dayText, ref, now = Date.now()) {
  const lines = readRows(text)
  let code = '',
    day = ''
  const byTime = new Map()
  const expected = new Map(ref.pairs.map(([a, b]) => [b, a]))
  const localNow = new Date(now + 8 * 3600000).toISOString()
  for (const [i, r] of lines.entries()) {
    try {
      const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}):00$/.exec(r.trade_time)
      requireValue(m, 'trade_time 须为 YYYY-MM-DD HH:MM:00。')
      const date = m[1].replaceAll('-', ''),
        time = m[2]
      if (!day) {
        requireValue(
          ref.sessions.includes(date),
          '需要 ' + ref.first + ' 至 ' + ref.last + ' 年本机日历中的有效交易日。',
        )
        day = date
        code = marketCode(r.ts_code, day)
      }
      requireValue(day === date && marketCode(r.ts_code, date) === code, '请先按证券和交易日拆分文件。')
      requireValue(m[1] + 'T' + time + ':00' <= localNow, '时间晚于本机的北京时间。')
      requireValue(
        expected.has(time) || extraSlots.includes(time),
        '时刻不在本次分钟末标签范围内，午休不计。',
      )
      requireValue(!byTime.has(time), '同一时刻重复，另见第 ' + (byTime.get(time)?.line ?? 0) + ' 行。')
      const b = fields(r, false)
      const closing = time === '14:58' || time === '14:59'
      byTime.set(time, { ...b, time, line: i + 2, start: expected.get(time) ?? null, closing })
    } catch (error) {
      throw Error('分钟第 ' + (i + 2) + ' 行。' + error.message)
    }
  }
  const slots = [...expected.keys(), ...extraSlots].sort().map(time => ({
    time,
    start: expected.get(time) ?? null,
    bar: byTime.get(time) ?? null,
  }))
  const missing = slots.filter(s => s.start && !s.bar).map(s => s.time)
  const records = [...byTime.values()].sort((a, b) => (a.time < b.time ? -1 : 1))
  const optional = records.filter(b => !b.start)
  const zeros = records.filter(b => b.volume === 0n)
  const outside = records.filter(b => b.outside)
  const blocks = []
  if (missing.length) blocks.push('参考时点缺 ' + missing.length + ' 个。缺行没有按零成交补齐。')
  if (outside.length)
    blocks.push(outside.length + ' 行成交额超出最低价和最高价对应的范围。请核对单位、舍入和复权口径。')
  if (records.some(b => b.closing && b.volume > 0n))
    blocks.push('14:58 或 14:59 有成交。需先核对收盘竞价分段，保留原值。')
  const main = records.filter(b => b.start)
  if (!main.some(b => b.volume > 0n)) blocks.push('参考时点没有正成交记录。')
  if (dayText !== null && localNow.slice(0, 10).replaceAll('-', '') === day)
    requireValue(localNow.slice(11, 19) >= '15:00:00', '当日尚未收盘，暂不对照日线。')
  const daily = dayText === null ? null : readDay(dayText, code, day)
  const variants = []
  if (!blocks.length) {
    const plain = total(main)
    variants.push({ caption: '不计 09:30', result: plain })
    if (byTime.has('09:30'))
      variants.push({ caption: '计入 09:30', result: total([byTime.get('09:30'), ...main]) })
    for (const v of variants) {
      v.diffs = daily ? valueKeys.filter(k => v.result[k] !== daily[k]) : null
    }
  }
  return {
    code,
    day,
    slots,
    records,
    optional,
    zeros,
    outside,
    missing,
    blocks,
    daily,
    variants,
    expected: expected.size,
  }
}

function decimal(n, digits = 2) {
  const v = n.toString().padStart(digits + 1, '0')
  return digits ? v.slice(0, -digits) + '.' + v.slice(-digits) : v
}

function example(ref, kind = 'complete') {
  requireValue(['complete', 'gap', 'auction', 'unit'].includes(kind), '请选择内置练习。')
  const code = '304999.SZ',
    day = '2025-12-26'
  const main = ref.pairs.map(([, time], n) => {
    const open = 1195n + BigInt(n % 17)
    const close = time === '15:00' ? 1210n : open + 1n
    const high = time === '15:00' ? 1210n : close + 1n
    const low = time === '15:00' ? 1210n : open - 1n
    const volume = 100n * BigInt(1 + (n % 9))
    return {
      time,
      open: time === '15:00' ? 1210n : open,
      high,
      low,
      close,
      volume,
      amount: close * volume,
    }
  })
  const boundary = (time, p, v) => ({
    time,
    open: p,
    close: p,
    low: p,
    high: p,
    volume: v,
    amount: p * v,
  })
  const parts = [
    boundary('09:30', 1200n, 500n),
    ...main,
    boundary('14:58', 1210n, kind === 'auction' ? 400n : 0n),
    boundary('14:59', 1210n, 0n),
  ]
    .filter(b => kind !== 'gap' || b.time !== '10:32')
    .sort((a, b) => (a.time < b.time ? 1 : -1))
  const rows = parts.map(b =>
    [
      code,
      day + ' ' + b.time + ':00',
      decimal(b.close),
      decimal(b.open),
      decimal(b.high),
      decimal(b.low),
      b.volume.toString(),
      decimal(kind === 'unit' && b.time === '10:32' ? b.amount * 1000n : b.amount),
    ].join(','),
  )
  const d = total(main)
  const line = [
    code,
    day.replaceAll('-', ''),
    decimal(d.open),
    decimal(d.high),
    decimal(d.low),
    decimal(d.close),
    decimal(d.volume, 2),
    decimal(d.amount, 5),
  ].join(',')
  return {
    minutes: [minuteFields.join(','), ...rows, ''].join('\n'),
    daily: [dayFields.join(','), line, ''].join('\n'),
  }
}

export const audit = Object.freeze({
  analyse,
  example,
  minuteFields,
  dayFields,
  valueKeys,
  decimal,
  cap,
})
