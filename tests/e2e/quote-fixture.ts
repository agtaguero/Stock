import type { ElectronApplication } from '@playwright/test'

// Only the Playwright process installs the transport fixture. No endpoint
// override, demo quote, key or testing switch is shipped with the app.
export async function intercept(app: ElectronApplication, { failFirst = false } = {}) {
  await app.evaluate(({ session }, failOnce) => {
    const isolated = session.fromPartition('guanchao-quotes', { cache: false })
    const calls: string[] = []
    Object.assign(globalThis, { quoteCalls: calls })
    isolated.fetch = async (request, init) => {
      const url = String(request)
      calls.push(url)
      if (url.endsWith('sz000001')) return new Response('not logged', { status: 503 })
      if (url.endsWith('sh600001'))
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Error('cancelled')))
        })
      if (url.endsWith('sh600002'))
        return new Response(null, { status: 429, headers: { 'Retry-After': '65' } })
      const attempt = calls.filter(s => s === url).length
      if (url === 'https://api.ashareapi.com/v1/changedist') {
        if (attempt === 2) return Response.json({ ok: true, endpoint: 'changedist', structured: [] })
        return Response.json({
          ok: true,
          endpoint: 'changedist',
          stale: true,
          degraded: true,
          stale_age_s: 75,
          structured: [
            {
              上涨: '2410',
              下跌: '2350',
              平盘: '240',
              涨停: '46',
              跌停: '8',
              停牌: '16',
              上涨占比: '99%',
            },
          ],
          data: 'ignored market text',
        })
      }
      if (failOnce) {
        if (attempt === 1) return Response.json({ ok: false, data: [], error: 'not logged' })
      } else if (attempt === 2) throw new Error('not logged')
      const data = []
      for (let i = 0; data.length < 30; i++) {
        const d = new Date(Date.parse('2026-03-27T05:00:00Z') - i * 86400000)
        if ([0, 6].includes(d.getUTCDay())) continue
        const date = d.toISOString().slice(0, 10)
        if (date >= '2026-02-15' && date <= '2026-02-23') continue
        const value = url.endsWith('sz300017')
          ? 11.85 + Math.sin(0.45 * i) * 0.75 + 0.04 * i
          : 25 + Math.cos(i * 0.65) * 1.25 - i * 0.08 + Math.sin(i * 1.8) * 0.45
        const open = value + Math.sin(i * 2.5) * 0.6 - 0.1
        data.push({
          date,
          open: open.toFixed(2),
          high: (Math.max(open, value) + 0.32).toFixed(2),
          low: (Math.min(open, value) - 0.17).toFixed(2),
          last: value.toFixed(2),
          volume: String(12000 + Math.round(1e4 * Math.sin(i))),
          amount: '31605000',
          turnover: '1.24',
        })
      }
      if (url.startsWith('https://free-api.tickflow.org/v1/klines?')) {
        data.splice(2, 1)
        data[0].last = '26.26'
        data.reverse()
        return Response.json({
          data: {
            timestamp: data.map(d => Date.parse(d.date + 'T00:00:00+08:00')),
            open: data.map(d => Number(d.open)),
            high: data.map(d => Number(d.high)),
            low: data.map(d => Number(d.low)),
            close: data.map(d => Number(d.last)),
          },
        })
      }
      if (url.endsWith('sh600667')) data.splice(1, 1)
      if (url.includes('/v1/kline?')) {
        // A different missing day on each side. A sub-fen adjustment in the first close.
        data.splice(2, 1)
        data[0].last = '26.249999'
        return Response.json({
          ok: true,
          endpoint: 'kline',
          data,
          stale: true,
          stale_age_s: 30,
          degraded: true,
        })
      }
      return new Response(
        JSON.stringify({
          ok: true,
          endpoint: 'quote',
          data,
          ...(url.endsWith('sh600000') ? { stale: true, stale_age_s: 360, degraded: true } : {}),
        }),
      )
    }
  }, failFirst)
}
export const requests = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as typeof globalThis & { quoteCalls: string[] }).quoteCalls)
