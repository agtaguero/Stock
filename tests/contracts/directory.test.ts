import { indexNames, localMatches } from '../../apps/desktop/renderer/quotes/directory'
import { describe, expect, it, vi } from 'vitest'
import { QuoteReader, readDirectory } from '../../apps/desktop/main/quotes'

const at = Date.parse('2026-12-29T08:30:00Z')
const timing = { requestedAt: at - 5, clock: () => at + 1 }
function record(code = '600321', name = '云湖设备') {
  return {
    code,
    name,
    symbol: code + '.SH',
    region: 'CN',
    exchange: 'SH',
    type: 'stock',
    note: 'private',
    ext: { listing_date: '2004-02-29', limit_up: 77, description: 'private' },
  }
}
function response(...rows: unknown[]) {
  return { exchange: 'SH', count: rows.length, data: rows }
}
const read = (...rows: unknown[]) => readDirectory(response(...rows), 'SH', at, timing)

describe('证券名录', () => {
  it('sorts by code, discards other segments and never forwards extra fields', () => {
    expect(read(record(), record('600002', '*ST 合成'), record('900000'))).toEqual({
      ok: true,
      directory: {
        source: 'tickflow-free/instruments',
        scope: 'personal-display',
        market: 'SH',
        requestedAt: at - 5,
        receivedAt: at,
        checkedAt: at + 1,
        excluded: 1,
        entries: [
          { name: '*ST 合成', symbol: '600002.SH', listingDate: '2004-02-29' },
          { name: '云湖设备', symbol: '600321.SH', listingDate: '2004-02-29' },
        ],
      },
    })
    expect(read(record('900000'))).toMatchObject({ ok: false, issue: 'empty' })
    expect(read(record('688999'), record('688998'))).toMatchObject({ ok: true })
  })

  it('does not make up listing days or extrapolate future dates', () => {
    for (const day of ['2003-02-29', '2027-01-01', '2000-2-1', '2000-00-00', null, undefined, 0]) {
      const value = read({ ...record(), ext: { listing_date: day } })
      expect(value.ok && value.directory.entries[0].listingDate).toBeNull()
    }
  })

  it('rejects mixed identities, ambiguous responses and unsafe display strings as a unit', () => {
    const doc = response(record())
    for (const extra of [
      { exchange: 'SZ' },
      { count: 3 },
      { data: [] },
      { data: null },
      { error: 'secret' },
      { ok: false },
      { stale: true },
      { degraded: true },
    ]) {
      expect(readDirectory({ ...doc, ...extra }, 'SH', at, timing).ok).toBe(false)
    }
    expect(read(record(), record())).toEqual({ ok: false, issue: 'format' })
    for (const extra of [
      { code: 600321 },
      { exchange: 'SZ' },
      { symbol: '600000.SH' },
      { symbol: '600321.SZ' },
      { region: 'HK' },
      { type: 'etf' },
      { name: '' },
      { name: ' ' },
      { name: 1 },
      { name: 'A\u202eDC' },
      { name: 'A\nB' },
      { name: 'A\u200BB' },
      { name: '<i>' },
      { name: 'X'.repeat(33) },
    ]) {
      expect(read(record('601111'), { ...record(), ...extra })).toEqual({ ok: false, issue: 'format' })
    }
    expect(read(...Array(8193).fill(record())).ok).toBe(false)
    expect(readDirectory(doc, 'SH', at, { ...timing, clock: () => at - 1 })).toEqual({
      ok: false,
      issue: 'clock',
    })
    expect(readDirectory(doc, 'SH', at, { ...timing, requestedAt: at + 1 })).toEqual({
      ok: false,
      issue: 'clock',
    })
  })

  it('accepts only fixed markets, never transmits user text or follows a redirect, shares quota', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(response(record())))
    const reader = new QuoteReader(fetch)
    for (const input of ['SH&search=abc', 'sh', 'SH/SZ', null, ['SH'], { market: 'SZ' }, 'BJ']) {
      expect(await reader.directory(input)).toEqual({ ok: false, issue: 'symbol' })
    }
    expect(fetch).not.toHaveBeenCalled()
    expect(await reader.directory('SH')).toMatchObject({ ok: true })
    expect(fetch.mock.calls[0][0]).toBe(
      'https://free-api.tickflow.org/v1/exchanges/SH/instruments?type=stock',
    )
    expect(fetch.mock.calls[0][1]).toMatchObject({
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    expect(fetch.mock.calls[0][1].headers).toBeUndefined()
    expect((await reader.directory('SZ')).ok).toBe(false)
    expect(fetch.mock.calls[1][0]).toBe(
      'https://free-api.tickflow.org/v1/exchanges/SZ/instruments?type=stock',
    )
    await reader.get('600001.SH')
    await reader.breadth()
    await reader.reference('600001.SH')
    expect(await reader.directory('SZ')).toMatchObject({ ok: false, issue: 'limit' })
    expect(fetch).toHaveBeenCalledTimes(5)
  })

  it('the larger memory bound applies to the directory only, even for streamed bodies', async () => {
    const rows = Array.from({ length: 4000 }, (_, i) => record(String(600000 + i))).filter(
      r => !r.code.startsWith('602'),
    )
    const valid = JSON.stringify(response(...rows))
    const reader = new QuoteReader(async () => new Response(valid))
    const data = await reader.directory('SH')
    expect(data.ok && data.directory.entries).toHaveLength(3000)
    for (const body of [valid + ' '.repeat(2 * 1024 * 1024), Uint8Array.of(255)]) {
      const tooBig = new QuoteReader(async () => new Response(body))
      expect((await tooBig.directory('SH')).ok).toBe(false)
    }
    const large = new QuoteReader(
      async () =>
        new Response(JSON.stringify(response(record())), { headers: { 'content-length': '2097153' } }),
    )
    expect((await large.directory('SH')).ok).toBe(false)
    const small = new QuoteReader(
      async () =>
        new Response(
          JSON.stringify({ ok: true, endpoint: 'quote', data: [], padding: ' '.repeat(128 * 1024) }),
        ),
    )
    expect(await small.get('600001.SH')).toEqual({ ok: false, issue: 'format' })
  })
})

it('uses local normalized names or market-qualified codes without guessing an ambiguous selection', () => {
  const dir = read(
    record(),
    record('601012', '云 湖'),
    record('603456', '*ST云湖'),
    record('600091', '云湖'),
  )
  if (!dir.ok) throw Error('invalid example')
  const rows = indexNames({ SH: dir.directory })
  const matches = (s: string) => localMatches(rows, s).map(r => r.symbol)
  expect(matches('云 湖')).toEqual(['600091.SH', '601012.SH', '600321.SH', '603456.SH'])
  expect(matches('＊ｓｔ')).toEqual(['603456.SH'])
  expect(matches('SH600')).toEqual(['600091.SH', '600321.SH'])
  expect(matches('600091.SZ')).toEqual([])
  expect(matches('sh600091.sh')).toEqual([])
  expect(matches('６０００９１．ｓｈ')).toEqual(['600091.SH'])
  expect(matches('.*')).toEqual([])
})
