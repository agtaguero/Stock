import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuoteReader } from '../../apps/desktop/main/quotes'

const at = Date.parse('2026-12-31T08:15:47.074Z')
const row = {
  上涨: '510',
  下跌: '470',
  平盘: '20',
  停牌: '4',
  涨停: '18',
  跌停: '3',
  上涨占比: '12%',
  摘要: 'private',
}
const sample = {
  ok: true,
  endpoint: 'changedist',
  data: 'private text',
  tables: [[row]],
  structured: [row],
  date: '2026-12-30',
  time: 2345,
  stale: true,
  degraded: true,
  stale_age_s: 12,
}
afterEach(() => vi.useRealTimers())
describe('手动查看市场涨跌家数', () => {
  it('固定无参数请求，不接收 Markdown、外部占比、代码和未经核对的日期时刻', async () => {
    vi.useFakeTimers({ now: at })
    const load = vi.fn(async (_url: string, _init: RequestInit) => Response.json(sample))
    const reader = new QuoteReader(load)
    expect(await reader.breadth()).toEqual({
      ok: true,
      market: {
        source: 'ashareapi/changedist',
        scope: 'personal-display',
        requestedAt: at,
        receivedAt: at,
        checkedAt: at,
        sessionDate: null,
        eventAt: null,
        stale: true,
        degraded: true,
        cacheSeconds: 12,
        up: 510,
        down: 470,
        flat: 20,
        suspended: 4,
        limitUp: 18,
        limitDown: 3,
      },
    })
    expect(load).toHaveBeenCalledOnce()
    expect(load.mock.calls[0]).toEqual([
      'https://api.ashareapi.com/v1/changedist',
      {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: expect.any(AbortSignal),
      },
    ])
  })
  it('只看顶层单行，拒绝缺项、非整数、重复、多表代填和超出集合的涨跌停', async () => {
    const check = (data: unknown) => new QuoteReader(async () => Response.json(data)).breadth()
    for (const bad of [
      { endpoint: 'market-overview' },
      { structured: undefined, data: { structured: [row] } },
      { structured: [row, row] },
      { structured: [] },
      { structured: row },
      { structured: [null] },
      { stale: 1 },
      { degraded: 'no' },
    ])
      expect(await check({ ...sample, ...bad })).toEqual({ ok: false, issue: 'format' })
    for (const field of ['上涨', '下跌', '平盘', '停牌', '涨停', '跌停']) {
      for (const value of [
        null,
        undefined,
        true,
        7,
        '',
        '-1',
        '0.1',
        '1e4',
        '1,000',
        '7万',
        '1234567',
        '08',
      ]) {
        expect(await check({ ...sample, structured: [{ ...row, [field]: value }] })).toEqual({
          ok: false,
          issue: 'format',
        })
      }
    }
    for (const bad of [{ 涨停: '511' }, { 跌停: '471' }])
      expect(await check({ ...sample, structured: [{ ...row, ...bad }] })).toEqual({
        ok: false,
        issue: 'format',
      })
    expect(
      await check({
        ...sample,
        structured: [{ ...row, 上涨: '0', 下跌: '0', 平盘: '0', 涨停: '0', 跌停: '0' }],
      }),
    ).toEqual({ ok: false, issue: 'empty' })
    expect(
      (await check({ ...sample, structured: [{ ...row, 上涨: '0', 涨停: '0', 停牌: '0' }] })).ok,
    ).toBe(true)
  })
  it('单票和市场共用在途、失败退避与取消，限制生效时没有后备网络请求', async () => {
    vi.useFakeTimers({ now: at })
    const load = vi.fn(async () => Response.json({ ok: false, retry_after_s: 47 }))
    const reader = new QuoteReader(load)
    const flight = reader.breadth()
    expect(await reader.get('600000')).toEqual({ ok: false, issue: 'busy' })
    expect(await reader.adjusted('600000')).toEqual({ ok: false, issue: 'busy' })
    expect(await flight).toEqual({ ok: false, issue: 'upstream', retryAt: at + 47000 })
    for (const p of [reader.get('600000'), reader.adjusted('600000'), reader.breadth()])
      expect(await p).toEqual({ ok: false, issue: 'limit', retryAt: at + 47000 })
    expect(load).toHaveBeenCalledOnce()
    const cancelled = new QuoteReader(async () => Response.json(sample))
    const request = cancelled.breadth()
    cancelled.cancel()
    expect(await request).toEqual({ ok: false, issue: 'cancelled' })
  })
  it('收到完整正文前时钟倒退或正文超长均不显示', async () => {
    vi.useFakeTimers({ now: at })
    const reader = new QuoteReader(async () => {
      vi.setSystemTime(at - 1)
      return Response.json(sample)
    })
    expect(await reader.breadth()).toEqual({ ok: false, issue: 'clock' })
    const large = new QuoteReader(async () => Response.json({ ...sample, data: ' '.repeat(131072) }))
    expect(await large.breadth()).toEqual({ ok: false, issue: 'format' })
  })
})
