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
const version = '2025-06-18'
let phase = 'init'
const limit = 512 * 1024
const options = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
const signal = AbortSignal.timeout(24000)
async function read(body) {
  const r = await fetch('https://api.winmale.com/v1/mcp', {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', ...body }),
    headers: options,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
  })
  const type = r.headers.get('content-type')?.split(';')[0]
  const json = type === 'application/json'
  const stream = type === 'text/event-stream'
  console.log('Minute response', phase, r.status, json ? 'json' : stream ? 'stream' : 'other')
  if (!r.ok || r.redirected) throw Error()
  if (phase === 'ready') {
    if (r.status !== 202) throw Error()
    await r.body?.cancel()
    return
  }
  if (
    r.status !== 200 ||
    (!json && !stream) ||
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
      if (stream && /\r?\n\r?\n/.test(text) && text.includes('data:')) break
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  const data = JSON.parse(
    json
      ? text
      : text
          .split(/\r?\n/)
          .filter(l => l.startsWith('data:'))
          .map(l => l.slice(5).trimStart())
          .join('\n'),
  )
  if (data?.jsonrpc !== '2.0' || data.id !== body.id || !data.result) {
    console.log(
      'Minute response rejected',
      Boolean(data.error),
      Number.isInteger(data.error?.code) ? data.error.code : 0,
    )
    throw Error()
  }
  if (phase === 'init') {
    const rev = data.result.protocolVersion
    if (!['2025-03-26', version, '2025-11-25'].includes(rev) || !data.result.capabilities?.tools)
      throw Error()
    options['MCP-Protocol-Version'] = rev
    const id = r.headers.get('mcp-session-id')
    if (id !== null) {
      if (!/^[!-~]{1,256}$/.test(id)) throw Error()
      options['Mcp-Session-Id'] = id
    }
  }
  return data.result
}
const props = [
  'ok',
  'success',
  'code',
  'error',
  'data',
  'rows',
  'result',
  'items',
  'content',
  'bars',
  'source',
  'trading_day',
  'symbol',
  'market',
  'bar_n',
  'updated_at',
  'summary',
  'value',
  'output',
  'results',
  'args',
]
function fields(x) {
  return Array.isArray(x)
    ? ['list', Math.min(x.length, 5000)]
    : x && typeof x === 'object'
      ? props.filter(f => Object.hasOwn(x, f))
      : typeof x
}
async function check() {
  await read({
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: 'Stock', version: '1.0.0-alpha' },
    },
  })
  phase = 'ready'
  await read({ method: 'notifications/initialized' })
  phase = 'minutes'
  const r = await read({
    id: 2,
    method: 'tools/call',
    params: {
      name: 'wmshare_market',
      arguments: { domain: 'kline', action: 'min_bars', symbol, date: day },
    },
  })
  if (r.isError) {
    console.log('Minute tool not available')
    return false
  }
  phase = 'format'
  const t = r.content?.[0]
  console.log(
    'Minute envelope',
    Array.isArray(r.content) ? r.content.length : 0,
    !!r.structuredContent,
    t?.type === 'text',
  )
  const d = r.structuredContent ?? (t?.type === 'text' ? JSON.parse(t.text) : {})
  console.log(
    'Minute fields',
    JSON.stringify([fields(d), fields(d.data), fields(d.result), fields(d.rows), fields(d.data?.data)]),
  )
  if (d.error || d.ok === false || d.success === false) return false
  const source = [d, d.data, d.data?.data, d.result, d.data?.result, d.rows].find(p =>
    Array.isArray(p?.bars),
  )
  if (!source) return false
  const bars = source.bars
  if (!bars.length || bars.length > 500) return false
  const venue = which.slice(0, 2)
  const identity = [symbol, symbol + '.' + venue, venue.toLowerCase() + '.' + symbol].includes(
    source.symbol,
  )
  const values = {
    identity,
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
  return (
    identity &&
    values.domestic &&
    values.date &&
    values.clock === bars.length &&
    values.numeric === bars.length
  )
}
try {
  if (!(await check())) process.exitCode = 1
} catch {
  console.log('Minute stopped', phase, signal.aborted ? 'timeout' : 'unverified')
  process.exitCode = 1
}
