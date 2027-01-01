// One prespecified public minute file. Do not log any headers, server text,
// transaction values, identifiers other than the two public sample choices, or exception details.
const which = process.env.SAMPLE
if (
  !['SH_MINUTES', 'SZ_MINUTES'].includes(which) ||
  process.env.GITHUB_REPOSITORY !== 'agtaguero/Stock' ||
  process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
  process.env.GITHUB_ACTIONS !== 'true'
)
  throw Error('Requires the manual contract job')
const symbol = which === 'SH_MINUTES' ? '600667' : '000001'
const day = '2026-12-30'
let phase = 'minutes'
const limit = 512 * 1024
const signal = AbortSignal.timeout(24000)
// Mirrors the fixed call shape of wmshare 4.66.4 kline.min_bars.
// No general-purpose expression, credentials or write operation.
async function check() {
  const body = {
    symbol,
    xs_lines: ['return kline.query_min_bars("' + symbol + '", "' + day + '")'],
    args: { 'print.plain': true },
    script_files: {},
    mode: 'call',
    market: 'cn',
  }
  const r = await fetch('https://api.winmale.com/v1/analysis/xs/eval', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
  })
  const d = await read(r)
  return compare(d)
}
async function read(r) {
  const json = r.headers.get('content-type')?.split(';')[0] === 'application/json'
  console.log('Minute response', phase, r.status, json ? 'json' : 'other')
  if (
    r.status !== 200 ||
    r.redirected ||
    !json ||
    !r.body ||
    Number(r.headers.get('content-length')) > limit
  )
    throw Error()
  const reader = r.body.getReader()
  let text = '',
    size = 0
  const decoder = new TextDecoder('utf-8', { fatal: true })
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        text += decoder.decode()
        break
      }
      if ((size += value.byteLength) > limit) throw Error()
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return JSON.parse(text)
}
async function compare(d) {
  phase = 'format'
  const source = d?.data?.result
  const fields = [
    'success',
    'error',
    'data',
    'rows',
    'result',
    'items',
    'bars',
    'source',
    'trading_day',
    'symbol',
    'sym',
    'market',
    'bar_n',
    'updated_at',
    'code',
    't',
    'hm',
    'close',
    'volume',
    'amount',
  ]
  const keys = obj =>
    Array.isArray(obj)
      ? ['list', Math.min(obj.length, 5000)]
      : obj && typeof obj === 'object'
        ? fields.filter(k => Object.hasOwn(obj, k))
        : typeof obj
  console.log(
    'Minute fields',
    JSON.stringify([keys(d), keys(d?.data), keys(source), keys(source?.bars), keys(source?.bars?.[0])]),
  )
  if (!d?.success || d.error || !Array.isArray(source?.bars)) return false
  const bars = source.bars
  if (!bars.length || bars.length > 500) return false
  const venue = which.slice(0, 2)
  const identity = [symbol, symbol + '.' + venue, venue.toLowerCase() + '.' + symbol].includes(
    source.symbol,
  )
  const values = {
    identity,
    echo: source.symbol != null || source.sym != null,
    declaredCn: source.market != null,
    domestic: source.market === 'cn',
    date: source.trading_day === day,
    updated: typeof source.updated_at === 'string',
    count: bars.length,
    reported: source.bar_n === bars.length,
    first: bars[0].t === '09:30',
    last: bars.at(-1).t === '15:00',
    numeric: 0,
    ohlc: 0,
    valid: 0,
    clock: 0,
    amEnd: 0,
    pmStart: 0,
    pmFirst: 0,
    pmOther: 0,
    avgInRange: 0,
    avgScaledInRange: 0,
    integerShares: 0,
    agree: 0,
    reverse: 0,
    distinct: 0,
    falls: 0,
    exact: 0,
    repaired: 0,
    sealed: 0,
    sampled: 0,
    unknown: 0,
  }
  const seen = new Set()
  for (const [i, b] of bars.entries()) {
    const prior = bars[i - 1]
    if (b.t === '11:30') values.amEnd++
    if (b.t === '13:00') values.pmStart++
    if (b.t === '13:01') values.pmFirst++
    if (!((b.t >= '09:30' && b.t <= '11:30') || (b.t > '13:00' && b.t <= '15:00'))) values.pmOther++
    const shares = b.volume * 100
    values.integerShares += Math.abs(Math.round(shares) - shares) < 1e-5
    const raw = b.amount / b.volume
    if (raw >= b.close * 0.5 && raw <= b.close * 1.5) values.avgInRange++
    if (raw / 100 >= b.close * 0.5 && raw / 100 <= b.close * 1.5) values.avgScaledInRange++
    values.clock += /^\d\d:\d\d$/.test(b.t)
    values.agree += typeof b.t === 'string' && b.t.replace(':', '') === b.hm
    if (prior && prior.t >= b.t) values.reverse++
    if (prior && (prior.volume > b.volume || prior.amount > b.amount)) values.falls++
    seen.add(b.t)
    values.numeric += [b.close, b.volume, b.amount].every(Number.isFinite)
    values.ohlc += [b.open, b.high, b.low, b.close].every(Number.isFinite)
    values.valid +=
      b.low > 0 && b.low <= b.close && b.low <= b.open && b.high >= b.open && b.high >= b.close
    const label = ['exact', 'repaired', 'sealed', 'sampled'].includes(b.quality) ? b.quality : 'unknown'
    values[label]++
  }
  values.distinct = seen.size
  console.log('Minute summary', JSON.stringify(values))
  if (
    !values.reported ||
    !values.date ||
    (values.echo && !identity) ||
    (values.declaredCn && !values.domestic) ||
    values.reverse ||
    values.clock !== bars.length ||
    values.numeric !== bars.length
  )
    return false
  phase = 'comparison'
  const cn = venue.toLowerCase() + symbol
  const daily = await read(
    await fetch('https://api.ashareapi.com/v1/quote?code=' + cn, {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal,
    }),
  )
  const dayRows = daily.data?.filter(b => b.date === day) ?? []
  if (!daily.ok || daily.endpoint !== 'quote' || dayRows.length !== 1) return false
  const raw = dayRows[0]
  const end = bars.at(-1)
  const integerCent = x => Math.round(x * 100) / 100 === x
  const digits = x =>
    (typeof x === 'number' && Number.isFinite(x)) || (typeof x === 'string' && /^\d+(\.\d+)?$/.test(x))
  const m = source.updated_at
  const marks = {
    compact: /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(m),
    ms: typeof m === 'string' && m.startsWith(day),
    zone: typeof m === 'string' && /(Z|\+08:00)$/.test(m),
    cents: bars.filter(b => [b.open, b.high, b.low, b.close].every(integerCent)).length,
    centAmounts: bars.filter(b => integerCent(b.amount)).length,
    wholeLots: bars.filter(b => Number.isSafeInteger(b.volume)).length,
    first11: seen.has('11:29'),
    timeGrid: bars.filter(b => (b.t >= '09:30' && b.t < '11:30') || (b.t >= '13:00' && b.t <= '15:00'))
      .length,
    sourceSeal: bars.filter(b => b.source === 'seal').length,
    codes: [daily.code, daily.symbol, raw.code, raw.symbol].filter(x => x != null).length,
    bad: [daily.code, daily.symbol, raw.code, raw.symbol].some(
      x => x != null && ![cn, symbol, symbol + '.' + venue].includes(x),
    ),
    start: bars[0].open === Number(raw.open),
    high: Math.max(...bars.map(b => b.high)) === Number(raw.high),
    low: Math.min(...bars.map(b => b.low)) === Number(raw.low),
    bound: bars.every(b => b.low >= Number(raw.low) && b.high <= Number(raw.high)),
    close: end.close === Number(raw.last),
    lots: digits(raw.volume),
    amount: digits(raw.amount),
    lotsSame: end.volume === Number(raw.volume),
    lotsNear: Math.abs(end.volume - Number(raw.volume)) <= 1,
    amountSame: end.amount === Number(raw.amount),
    amountNear: Math.abs(end.amount - Number(raw.amount)) <= 1,
  }
  console.log('Minute comparison', JSON.stringify(marks))
  return !marks.bad && marks.close
}
try {
  if (!(await check())) process.exitCode = 1
} catch {
  console.log('Minute stopped', phase, signal.aborted ? 'timeout' : 'unverified')
  process.exitCode = 1
}
