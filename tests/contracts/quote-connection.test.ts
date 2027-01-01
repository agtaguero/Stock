import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QuoteConnection, QuoteFailure } from '@stock/contracts'
import { QuoteReader } from '../../apps/desktop/main/quotes'
import { connectionMessage } from '../../apps/desktop/renderer/quotes/connection'
import { acceptPage } from '../../apps/desktop/renderer/quotes/watchDesk'

const key = '600000.SH'
const cases: [string, QuoteConnection][] = [
  ['INTERNET_DISCONNECTED', 'offline'],
  ['NAME_NOT_RESOLVED', 'dns'],
  ['DNS_TIMED_OUT', 'dns'],
  ['PROXY_CONNECTION_FAILED', 'proxy'],
  ['TUNNEL_CONNECTION_FAILED', 'proxy'],
  ['CERT_AUTHORITY_INVALID', 'certificate'],
  ['CERT_DATE_INVALID', 'certificate'],
  ['CERT_COMMON_NAME_INVALID', 'certificate'],
  ['CERT_REVOKED', 'certificate'],
  ['CONNECTION_CLOSED', 'disconnected'],
  ['NETWORK_CHANGED', 'disconnected'],
  ['CONNECTION_RESET', 'disconnected'],
  ['ADDRESS_UNREACHABLE', 'unreachable'],
  ['CONNECTION_REFUSED', 'unreachable'],
  ['TIMED_OUT', 'start-timeout'],
  ['CONNECTION_TIMED_OUT', 'start-timeout'],
]
afterEach(() => vi.useRealTimers())
describe('个人手查只带回固定来源和错误类别', () => {
  it.each(cases)('识别 %s，不传地址、堆栈或异常对象', async (label, reason) => {
    const transport = vi.fn(async () => {
      throw Object.assign(Error('net::ERR_' + label), { note: 'PRIVATE' })
    })
    const result = await new QuoteReader(transport).reference(key)
    expect(transport).toHaveBeenCalledOnce()
    expect(result).toEqual({
      ok: false,
      issue: reason === 'start-timeout' ? 'timeout' : 'network',
      connection: { source: 'tickflow', reason },
    })
    if (result.ok) throw Error()
    expect(connectionMessage(result, 'fallback')).toMatch(/^TickFlow · /)
  })
  it('九种手动入口和收盘两种口径，主次服务分开标明，不跨服务补查', async () => {
    const transport = vi.fn(async () => {
      throw Error('net::ERR_NAME_NOT_RESOLVED')
    })
    const a = new QuoteReader(transport)
    const b = new QuoteReader(transport)
    const home = await a.get(key)
    const primary = [
      home,
      await a.group([key, '000001.SZ']),
      await a.breadth(),
      await a.adjusted(key),
      await a.marketClose('trade'),
      await b.marketClose('updown'),
    ]
    const history = [
      await b.reference(key),
      await b.directory('SH'),
      await b.history({ kind: 'stock', symbol: key }),
      await b.longHistory({ symbol: key, adjust: 'none' }),
    ]
    for (const r of [...primary, ...history]) {
      expect(r).toEqual({
        ok: false,
        issue: 'network',
        connection: { source: primary.some(p => p === r) ? 'ashareapi' : 'tickflow', reason: 'dns' },
      })
    }
    expect(acceptPage([key], home)).toMatchObject({
      accepted: false,
      reason: expect.stringContaining('DNS'),
    })
    expect(transport).toHaveBeenCalledTimes(10)
  })
  it('不从网址、模糊部分、异常正文或访问器猜测原因', async () => {
    const getter = vi.fn(() => 'net::ERR_NAME_NOT_RESOLVED')
    for (const thrown of [
      'net::ERR_INTERNET_DISCONNECTED',
      { message: 'net::ERR_TIMED_OUT' },
      new Error('PRIVATE'),
      Object.defineProperty(new Error(), 'message', { get: getter }),
      new Error('net::ERR_CERT_DATE_INVALID PRIVATE'),
      new Error('https://example.invalid/net::ERR_NAME_NOT_RESOLVED'),
    ]) {
      const result = await new QuoteReader(async () => {
        throw thrown
      }).reference(key)
      expect(result).toEqual({
        ok: false,
        issue: 'network',
        connection: { source: 'tickflow', reason: 'before-response' },
      })
    }
    expect(getter).not.toHaveBeenCalled()
  })
  it('响应头后读取中断，保留冷却，按原入口手动恢复', async () => {
    const now = Date.parse('2026-06-30T02:30:00Z')
    vi.useFakeTimers({ now })
    const partial = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"PRIVATE":'))
      },
      pull(c) {
        c.error(new Error('net::ERR_NAME_NOT_RESOLVED'))
      },
    })
    const send = vi.fn(async () =>
      Response.json({
        ok: true,
        endpoint: 'quote',
        data: [{ date: '2026-06-29', open: 10, high: 11, low: 9, last: 10 }],
      }),
    )
    send.mockResolvedValueOnce(new Response(partial, { headers: { 'Retry-After': '45' } }))
    const reader = new QuoteReader(send)
    expect(await reader.get(key)).toEqual({
      ok: false,
      issue: 'network',
      connection: { source: 'ashareapi', reason: 'reading' },
      retryAt: now + 45000,
    })
    expect(partial.locked).toBe(false)
    expect(await reader.reference(key)).toEqual({ ok: false, issue: 'limit', retryAt: now + 45000 })
    await vi.advanceTimersByTimeAsync(45000)
    expect(send).toHaveBeenCalledOnce()
    expect((await reader.get(key)).ok).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('无效 UTF-8、截断的 JSON 和连接中断不混淆，也保留服务端等待', async () => {
    for (const body of [new Uint8Array([0xc2, 0xff]), '{', 'PRIVATE']) {
      const result = await new QuoteReader(
        async () => new Response(body, { headers: { 'retry-after': '32' } }),
      ).get(key)
      expect(result).toEqual({ ok: false, issue: 'format', retryAt: expect.any(Number) })
    }
  })
  it.each([401, 403, 500, 502, 503, 599])('HTTP %i 不转发原因短语和任意正文', async status => {
    const result = await new QuoteReader(
      async () => new Response('PRIVATE', { status, statusText: 'PRIVATE' }),
    ).get(key)
    expect(result).toEqual({
      ok: false,
      issue: 'unavailable',
      connection: { source: 'ashareapi', reason: status >= 500 ? 'service' : 'denied' },
    })
  })
  it('未知诊断只能使用原提示', () => {
    for (const info of [
      { source: 'bad', reason: 'dns' },
      { source: 'ashareapi', reason: 'toString' },
      { source: 'tickflow', reason: 'PRIVATE' },
    ])
      expect(
        connectionMessage({ ok: false, issue: 'network', connection: info } as QuoteFailure, 'fallback'),
      ).toBe('fallback')
  })
})
