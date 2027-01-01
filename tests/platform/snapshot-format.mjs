// One prespecified public snapshot. Do not log any headers, server text,
// transaction values, identifiers other than the two public sample choices, or exception details.
const which = process.env.SAMPLE
if (
  !['SH_SNAPSHOT', 'SZ_SNAPSHOT'].includes(which) ||
  process.env.GITHUB_REPOSITORY !== 'agtaguero/Stock' ||
  process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
  process.env.GITHUB_ACTIONS !== 'true'
)
  throw Error('Requires the manual contract job')
const symbol = which === 'SH_SNAPSHOT' ? '600667' : '000001'
let phase = 'snapshot'
const limit = 512 * 1024
const signal = AbortSignal.timeout(24000)
// Mirrors the fixed call shape of wmshare 4.66.4 kline.snapshot.
// No general-purpose expression, credentials or write operation.
async function check() {
  const body = {
    symbol,
    xs_lines: ['return kline.snapshot("' + symbol + '")'],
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
  console.log('Snapshot response', phase, r.status, json ? 'json' : 'other')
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
  const b = d?.data?.result
  const v = which.slice(0, 2)
  const code = v.toLowerCase() + symbol
  const echo = [symbol, symbol + '.' + v, code, v.toLowerCase() + '.' + symbol, 'cn.' + symbol]
  const fields = [
    'symbol',
    'market',
    'name',
    'industry',
    'kline_date',
    'kline_sas',
    'is_st',
    'is_suspend',
    'volume',
    'amount',
    'percent',
    'close',
  ]
  const types = fields.map(k => (b?.[k] == null ? 'absent' : typeof b[k]))
  console.log('Snapshot fields', !!d?.success, !d?.error, Array.isArray(b), JSON.stringify(types))
  if (!d?.success || d?.error || !b || Array.isArray(b)) return false
  const t = b.kline_sas
  const match = typeof t === 'string' ? t : ''
  const day = b.kline_date
  const amount = b.amount
  const lots = b.volume
  const status = {
    echo: echo.includes(b.symbol),
    bare: b.symbol === symbol,
    cn: b.symbol === 'cn.' + symbol,
    venue: b.symbol === v.toLowerCase() + '.' + symbol,
    mainland: b.market == null || b.market === 'cn',
    date: typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day),
    prev: day === '2026-12-31',
    length: Math.min(match.length, 100),
    aligned: match.slice(0, 10) === day,
    compact: match.slice(0, 8) === String(day).replaceAll('-', ''),
    stamp: /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(match),
    hasClock: /\d\d:\d\d:\d\d/.test(match),
    digits: /^\d+$/.test(match),
    zone: /(Z|\+08:?00)$/.test(match),
    finite: [b.close, amount, lots, b.percent].every(Number.isFinite),
    price: b.close > 0 && Math.round(b.close * 100) / 100 === b.close,
    change: Math.abs(b.percent) <= 1,
    sharePrecision: Math.round(lots * 100) / 100 === lots,
    fen: Math.round(amount * 100) / 100 === amount,
    scale: amount / (lots * 100) > b.close * 0.5 && amount / (lots * 100) < b.close * 1.5,
    flags: typeof b.is_suspend === 'boolean' && typeof b.is_st === 'boolean',
  }
  console.log('Snapshot contract', JSON.stringify(status))
  if (!status.echo || !status.mainland || !status.date || !status.price) return false
  phase = 'comparison'
  const daily = await read(
    await fetch('https://api.ashareapi.com/v1/quote?code=' + code, {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal,
    }),
  )
  const found = daily.data?.filter(b => b.date === day) ?? []
  if (!daily.ok || daily.endpoint !== 'quote' || found.length !== 1) return false
  const row = found[0]
  const aligned = {
    freshest: day === daily.data[0].date,
    price: b.close === Number(row.last),
    lots: lots === Number(row.volume),
    amount: amount === Number(row.amount),
    identity: [daily.code, daily.symbol, row.code, row.symbol].every(x => x == null || echo.includes(x)),
  }
  console.log('Snapshot match', JSON.stringify(aligned))
  return aligned.identity && aligned.price
}
try {
  if (!(await check())) process.exitCode = 1
} catch {
  console.log('Snapshot stopped', phase, signal.aborted ? 'timeout' : 'unverified')
  process.exitCode = 1
}
