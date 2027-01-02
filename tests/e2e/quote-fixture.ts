import type { ElectronApplication } from '@playwright/test'
import { longSession } from '../../packages/contracts/longHistory'

import { quoteSession } from '../../packages/contracts/online'

// Only local generated records cross the Playwright boundary.
function minuteExample() {
  const dateList = Array.from({ length: 60 }, (_, i) =>
    new Date(Date.now() - (i + 2) * 86400000).toISOString().slice(0, 10),
  )
    .filter(d => quoteSession(d) !== false)
    .slice(0, 3)
  const day = dateList.map(date => ({
    date,
    open: 25.5,
    high: 26.5,
    low: 24,
    last: 26.25,
    volume: 12000,
    amount: 30850000,
    turnover: '1.24',
  }))
  let volume = 0
  const bars = Array.from({ length: 241 }, (_, i) => {
    const n = i < 120 ? 570 + i : 780 + i - 120
    const t = String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
    const close =
      i === 240
        ? 2625
        : Math.round(
            2549 +
              0.19 * i -
              48 * Math.sin(i / 58) +
              17 * Math.sin(i / 15) +
              7 * Math.cos(i / 3) +
              5 * Math.sin(i * 1.4) -
              36 * Math.exp(-((i - 83) ** 2) / 115) +
              19 * Math.exp(-((i - 136) ** 2) / 100),
          )
    volume +=
      i === 180
        ? -41
        : Math.round(31 + 17 * Math.cos(i / 8) + 40 * (1 - i / 240) ** 4 + 21 * Math.sin(i / 2) ** 4)
    return {
      t,
      hm: t.replace(':', ''),
      open: i === 0 ? 25.5 : (close - 1) / 100,
      low: i === 0 ? 25.48 : (close - 4) / 100,
      high: (close + 2) / 100,
      close: close / 100,
      volume,
      amount: volume * 2570,
      quality: i === 120 ? 'repaired' : i === 119 ? 'sealed' : 'sampled',
    }
  })
  const scale = 12000 / volume
  for (const b of bars) {
    b.volume = Math.round(b.volume * scale)
    b.amount = b.volume * 2570
  }
  return { day, bars: bars.filter((_, i) => ![35, 36, 122].includes(i)) }
}

// Only the Playwright process installs the transport fixture. No endpoint
// override, demo quote, key or testing switch is shipped with the app.
export async function intercept(
  app: ElectronApplication,
  {
    failFirst = false,
    lengthy = false,
    compare = false,
    archive = false,
    pairDrop = false,
    pairUpstream = false,
    shift = false,
    factorFault = '',
  } = {},
) {
  const dates = lengthy
    ? Array.from({ length: 1600 }, (_, i) => Date.UTC(2026, 11, 29 - i)).filter(t =>
        longSession(new Date(t).toISOString().slice(0, 10)),
      )
    : []
  await app.evaluate(
    (
      { session },
      { failOnce, days, comparison, archiveData, pair, problem, pairDrop, pairUpstream },
    ) => {
      const isolated = session.fromPartition('guanchao-quotes', { cache: false })
      const calls: string[] = []
      Object.assign(globalThis, { quoteCalls: calls })
      isolated.fetch = async (request, init) => {
        const url = String(request)
        calls.push(url)
        if (archiveData) {
          if (
            failOnce &&
            calls.length === 1 &&
            url === 'https://api.ashareapi.com/v1/quote?code=sh600667'
          )
            return new Response('private', { status: 503 })
          if (url === 'https://api.ashareapi.com/v1/quote?code=sh600667')
            return Response.json({ ok: true, endpoint: 'quote', data: archiveData.day })
          if (
            url ===
            'https://api.ashareapi.com/v1/quote?code=sh600667,sz300017,sh600321,sz300123,sh600322'
          ) {
            return Response.json({
              ok: true,
              endpoint: 'quote',
              data: archiveData.day.map(item => ({ ...item, symbol: 'sh600667' })),
            })
          }
          if (url !== 'https://api.winmale.com/v1/analysis/xs/eval' || init?.method !== 'POST')
            throw Error('unexpected')
          const body = JSON.parse(String(init.body))
          if (body.symbol === '600002' && body.xs_lines?.[0] === 'return kline.snapshot("600002")')
            return new Response(null, { status: 429, headers: { 'Retry-After': '65' } })
          if (body.symbol === '600667' && body.xs_lines?.[0] === 'return kline.snapshot("600667")') {
            const n = calls.filter(x => x === url).length
            if (n === 3)
              return new Promise<Response>((_, reject) =>
                init.signal?.addEventListener('abort', () => reject(Error('cancelled'))),
              )
            const day = archiveData.day[0]
            return Response.json({
              success: true,
              data: {
                result: {
                  symbol: n === 2 ? '600666' : '600667',
                  kline_date: day.date,
                  kline_sas: 'private',
                  name: 'private',
                  is_st: true,
                  is_suspend: false,
                  close: day.last,
                  volume: day.volume,
                  amount: day.amount - 0.16,
                },
              },
            })
          }
          const row = archiveData.day.find(
            d => body.xs_lines?.[0] === 'return kline.query_min_bars("600667", "' + d.date + '")',
          )
          if (!row || body.symbol !== '600667') throw Error('unexpected query')
          if (row === archiveData.day[2])
            return new Promise<Response>((_, reject) =>
              init.signal?.addEventListener('abort', () => reject(Error('cancelled'))),
            )
          const bars = archiveData.bars.map((b, i) =>
            row === archiveData.day[1] && i === archiveData.bars.length - 1 ? { ...b, close: 26.24 } : b,
          )
          return Response.json({
            success: true,
            data: {
              result: {
                updated_at: row.date + ' 15:45:00',
                bars,
                bar_n: bars.length,
                trading_day: row.date,
              },
            },
          })
        }
        if (url.startsWith('https://money-tree.eyunzhu.com/')) {
          const file = url.slice('https://money-tree.eyunzhu.com'.length).split('?')[0]
          if (
            ![
              '/daily_kline/date/20260327.csv',
              '/daily_kline/date/20260326.csv',
              '/adj_factor/date/20260327.csv',
              '/adj_factor/date/20260326.csv',
              '/daily_kline/origin/600667.SH.csv',
              '/adj_factor/stock/600667.SH.csv',
            ].includes(file)
          )
            return new Response(null, { status: 400 })
          if (calls.filter(x => x === url).length === 2 && file.startsWith('/daily_kline'))
            return new Promise<Response>((_, reject) => {
              init?.signal?.addEventListener('abort', () => reject(Error('cancelled')))
            })
          const dest = 'https://money-tree-data.eyunzhu.com' + file + '?sample=fiction'
          return Response.json({
            code: 0,
            data: { url: dest, expires_at: Math.floor(Date.now() / 1000) + 60, expires_in: 60 },
          })
        }
        if (url.startsWith('https://money-tree-data.eyunzhu.com/')) {
          if (url.includes('/daily_kline/date/')) {
            const header = 'symbol,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount'
            if (pair && url.includes('/20260326.csv?')) {
              const rows = [
                '600667.SH,20260326,26.15,26.62,25.98,26.50,26.60,,,12001,31600',
                '000002.SZ,20260326,7.24,7.31,7.18,7.26,,,,,',
                '300017.SZ,20260326,10.00,10.50,9.88,10.40,10.20,,,2011,1234',
                ...Array.from({ length: 26 }, (_, n) => {
                  const symbol = n % 2 === 0 ? String(600220 + n) + '.SH' : String(300110 + n) + '.SZ'
                  const last = [10.0, 10.6, 10.0, 10.1, 9.9][n % 5]
                  return [
                    symbol,
                    20260326,
                    10,
                    10.62,
                    9.49,
                    last,
                    [10.3, 10, 9.8, 10.1, ''][n % 5],
                    '',
                    '',
                    12001,
                    12001,
                  ].join(',')
                }),
                ...Array.from(
                  { length: 13 },
                  (_, i) => String(600700 + i) + '.SH,20260326,9.90,10.00,9.87,10.00,9.98,,,12002,12003',
                ),
              ]
              return new Response([header, ...rows.reverse()].join('\n'))
            }
            const rows = [
              '600667.SH,20260327,26.15,26.57,25.98,26.25,25.00,1.25,5,12000,31604.9',
              '000002.SZ,20260327,7.24,7.31,7.18,7.26,,,,,',
              '920033.BJ,20260327,10.00,10.50,9.88,10.40,10.20,,,2011,1234',
              '600677.SH,20260327,26.15,26.57,25.98,28.25,25.00,,,12000,31604.9',
              '300090.SZ,20260327,9.00,10,8.80,9.90,9.83,,,0.001,411',
              ...Array.from({ length: 30 }, (_, n) => {
                const c = 9.5 + ((n * 7) % 11) / 10
                return (
                  (n % 2 === 0 ? String(600220 + n) + '.SH' : String(300110 + n) + '.SZ') +
                  ',20260327,10,10.62,9.49,' +
                  c.toFixed(2) +
                  ',10,,,' +
                  (11000 + 100 * n) +
                  ',' +
                  (11000 + 100 * n)
                )
              }),
            ]
            return new Response([header, ...rows].join('\n'))
          }
          if (pair && url.includes('/adj_factor/date/')) {
            const earlier = url.includes('20260326.csv?')
            const visit = calls.filter(c => c === url).length
            if (earlier && visit === 1 && problem === 'late') {
              await new Promise<void>(done => {
                Object.assign(globalThis, { completeFactors: done })
              })
            }
            const when = earlier && !(visit === 1 && problem === 'date') ? '20260326' : '20260327'
            const lines = [
              'symbol,trade_date,adj_factor',
              '600667.SH,' + when + ',' + (earlier ? '1.00' : '1.06'),
              '000002.SZ,' + when + ',1',
              '920001.BJ,' + when + ',2',
              '000003.SZ,' + when + ',0',
              ...Array.from({ length: 30 }, (_, n) => {
                if (n === 8 || (earlier && n === 4) || (!earlier && n === 7)) return ''
                const code = n % 2 === 0 ? String(600220 + n) + '.SH' : String(300110 + n) + '.SZ'
                const value = earlier ? '1' : ['1', '1.06001', '1.0001', '1', '0.99'][n % 5]
                return code + ',' + when + ',' + value
              }).filter(Boolean),
            ]
            return new Response(lines.join('\n'))
          }
          if (url.includes('/adj_factor/')) {
            if (calls.filter(c => c === url).length === 2) return new Response(null, { status: 503 })
            return new Response(
              [
                'symbol,trade_date,adj_factor',
                '600667.SH,20260323,0.99608',
                '600667.SH,20260325,0.99608',
                '600667.SH,20260326,1',
                '600667.SH,20260327,1.01',
              ].join('\n'),
            )
          }
          return new Response(
            [
              'symbol,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount',
              '600667.SH,19920803,27,26,24,25.50,26,,,110,22',
              '600667.SH,20260323,25,26,24,25.50,,,,,0',
              '600667.SH,20260325,25,26,24,25.50,25.40,,,21093.80,31605.50',
              '600667.SH,20260326,25,26,24,25.25,25.40,,,110,22',
              '600667.SH,20260327,26.15,26.57,25.98,26.25,25.00,,,12000.48,31604.99968',
            ].join('\r\n'),
          )
        }
        if (url.includes('/v1/quote?code=') && url.includes(',')) {
          const symbols = url.split('code=')[1].split(',')
          const n = calls.filter(v => v === url).length
          if (comparison) {
            if (n === 3) return new Response(null, { status: 503 })
            if (n === 5)
              return new Promise<Response>((_, reject) => {
                init?.signal?.addEventListener('abort', () => reject(Error('cancelled')))
              })
            const days = [
              '2026-06-26',
              '2026-06-25',
              '2026-06-24',
              '2026-06-23',
              '2026-06-22',
              '2026-06-18',
            ]
            const data = days.flatMap((date, i) =>
              symbols.flatMap((symbol, j) => {
                if ((j === 2 && n === 1) || (j === 1 && n === 2)) return []
                if (j === 0 && ((n === 1 && i === 0) || (n !== 1 && i === 5))) return []
                const change = j === 0 && n !== 1 && i === 1
                return [
                  {
                    symbol,
                    date,
                    open: 12.83,
                    high: 13.33,
                    low: 12.55,
                    last: change ? 13.01 : 12.97,
                    volume: change ? 12050 : 12000,
                    amount: change ? 15590000.00000001 : 15590000,
                    turnover:
                      i === 1
                        ? change
                          ? 0.45
                          : null
                        : i === 2 && n !== 1 && j === 0
                          ? null
                          : i === 3
                            ? null
                            : 0.4,
                  },
                ]
              }),
            )
            return Response.json({ ok: true, endpoint: 'quote', data })
          }
          if (days.length && symbols.length === 5) {
            const data = days.slice(0, 30).flatMap((t, i) =>
              symbols
                .flatMap((symbol, j) => {
                  if (i === 12 || (i === 0 && j === 1) || (i === 7 && j === 3) || (i >= 22 && j === 4))
                    return []
                  const v = 1025 + 1120 * j + ((i * 7 + j * 31) % 13) * 9
                  const last =
                    i === 4 && j === 1 ? (1025 + 1120 + ((5 * 7 + 31) % 13) * 9) / 100 : v / 100
                  return [
                    {
                      symbol,
                      date: new Date(t).toISOString().slice(0, 10),
                      last,
                      open: (v + 15) / 100,
                      high: (v + 130) / 100,
                      low: (v - 130) / 100,
                      volume: 14520 + i * 81 + j * 493,
                      amount: 13820000 + j * 11872,
                    },
                  ]
                })
                .reverse(),
            )
            return Response.json({ ok: true, endpoint: 'quote', data })
          }
          if (symbols.includes('sh600001'))
            return new Promise<Response>((_, reject) => {
              init?.signal?.addEventListener('abort', () => reject(Error('cancelled')))
            })
          if (symbols.includes('sh600002'))
            return new Response(null, { status: 429, headers: { 'Retry-After': '65' } })
          const dates = ['2026-06-25', '2026-06-24', '2026-06-23', '2026-06-22']
          const data = dates.flatMap((date, i) =>
            symbols
              .flatMap((symbol, j) => {
                if (symbol === 'sh600003' || (j === 1 && i === 0) || (n === 3 && i === 0)) return []
                return [
                  {
                    symbol: n === 2 && j === 1 ? 'sz300333' : symbol,
                    date,
                    last: j === 0 ? 12.21 - i : 18.45 + i,
                    open: 14,
                    high: 23,
                    low: 7,
                    volume: 200,
                    turnover: 1,
                    amount: 130,
                  },
                ]
              })
              .reverse(),
          )
          return Response.json({ ok: true, endpoint: 'quote', data })
        }
        if (url.endsWith('sz000001')) return new Response('not logged', { status: 503 })
        if (url.endsWith('sh600001'))
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(Error('cancelled')))
          })
        if (url.endsWith('sh600002'))
          return new Response(null, { status: 429, headers: { 'Retry-After': '65' } })
        const attempt = calls.filter(s => s === url).length
        if (url.startsWith('https://free-api.tickflow.org/v1/klines?') && url.includes('count=1000')) {
          const query = new URL(url).searchParams
          if (query.get('symbol') === '600001.SH')
            return new Promise<Response>((_, reject) => {
              init?.signal?.addEventListener('abort', () => {
                Object.assign(globalThis, { longAborted: true })
                reject(Error('cancelled'))
              })
            })
          if (attempt === 2) return Response.json({ symbol: '000002.SZ', data: {} })
          const forward = query.get('adjust') === 'forward'
          const values = days
            .slice(0, 1001)
            .map((t, i) => {
              const estimate =
                25 +
                1.3 * Math.sin(i * 0.04) +
                0.68 * Math.sin(i * 0.17) +
                2.8 * Math.sin(i * 0.012) -
                i * 0.008
              const price = (d: number) =>
                Number((estimate + d).toFixed(2)) *
                (forward ? (i > 482 ? 0.89353426213662 : i > 83 ? 0.97314926532113 : 1) : 1)
              return {
                t,
                o: price(i % 5 === 1 ? -0.2 : 0.14),
                h: price(0.35),
                l: price(-0.45),
                c: price(0),
              }
            })
            .filter((_, i) => i !== (forward ? 11 : 21))
            .reverse()
          return Response.json({
            data: {
              timestamp: values.map(row => row.t),
              open: values.map(row => row.o),
              high: values.map(row => row.h),
              low: values.map(row => row.l),
              close: values.map(row => row.c),
            },
          })
        }
        if (url.startsWith('https://free-api.tickflow.org/v1/klines?') && url.includes('count=250')) {
          const symbol = new URL(url).searchParams.get('symbol')
          if (symbol === '600001.SH')
            return new Promise<Response>((_, reject) => {
              init?.signal?.addEventListener('abort', () => reject(Error('cancelled')))
            })
          if (attempt === 2) return Response.json({ symbol: '000002.SZ', data: {} })
          const equity = symbol === '000001.SZ'
          const bars = []
          for (let i = 0; bars.length < 250; i++) {
            const at = new Date(Date.parse('2026-12-29T00:00:00Z') - i * 86400000)
            const mmdd = at.toISOString().slice(5, 10).replace('-', '')
            if (
              [0, 6].includes(at.getUTCDay()) ||
              (at.getUTCFullYear() === 2026 &&
                [
                  '0101-0103',
                  '0215-0223',
                  '0404-0406',
                  '0501-0505',
                  '0619-0621',
                  '0925-0927',
                  '1001-1007',
                ].some(s => s.slice(0, 4) <= mmdd && mmdd <= s.slice(-4)))
            )
              continue
            if ((!equity && mmdd === '1208') || (equity && mmdd === '1215')) continue
            const value = equity
              ? 12.5 + Math.sin(i * 0.14) * 0.7 + 1.3 * Math.sin(i * 0.033) - i * 0.008
              : 3224.537 + Math.sin(i * 0.082) * 128 + Math.cos(i * 0.023) * 172 - i * 2
            const chop = (x: number) => Number(x.toFixed(equity ? 2 : 3))
            bars.unshift({
              t: at.getTime(),
              open: chop(value + (i % 11 === 2 ? 0 : i % 3 === 0 ? 0.1 : -0.1)),
              close: chop(value),
              high: chop(value + 0.2),
              low: chop(value - 0.3),
            })
          }
          return Response.json({
            data: {
              timestamp: bars.map(v => v.t),
              open: bars.map(v => v.open),
              high: bars.map(v => v.high),
              low: bars.map(v => v.low),
              close: bars.map(v => v.close),
            },
          })
        }
        if (url.startsWith('https://free-api.tickflow.org/v1/exchanges/')) {
          const exchange = url.includes('/SH/') ? 'SH' : 'SZ'
          if (attempt === 2 && exchange === 'SH')
            return Response.json({ exchange: 'SZ', data: [], count: 0 })
          if (attempt === 2 && exchange === 'SZ')
            return new Promise<Response>((_, reject) => {
              init?.signal?.addEventListener('abort', () => reject(Error('cancelled')))
            })
          const names =
            exchange === 'SH'
              ? [
                  '云湖设备',
                  '光桥电气',
                  '南塘材料',
                  '澄远动力',
                  '青禾制造',
                  '临汀软件',
                  '海川精工',
                  '云桥电力',
                  '松云材料',
                ]
              : ['云湖智慧', '河畔科技', '石湾材料', '星浦设备', '云间工具', '红枫电力', '*ST田野']
          const data = names.map((name, i) => {
            const code = String((exchange === 'SH' ? 600321 : 300123) + i)
            return {
              code,
              symbol: code + '.' + exchange,
              region: 'CN',
              type: 'stock',
              exchange,
              name,
              ext: { listing_date: i === 1 ? null : '2016-06-17', private: 'discard' },
            }
          })
          if (exchange === 'SZ')
            data.push({ ...data[0], code: '200000', symbol: '200000.SZ', name: '不支持' })
          return Response.json({ count: data.length, exchange, data })
        }
        if (url.startsWith('https://api.ashareapi.com/v1/market-overview?type=')) {
          const trade = url.endsWith('=trade')
          const date = trade === (attempt === 1) ? '2026-12-29' : '2026-12-28'
          const points = [
            ['最低', '3396.237', '9922.785', '2150.00'],
            ['最高', '3396.737', '10132.912', '2204.58'],
            ['收盘', '3396.5371', '10114.015', '2155.14'],
          ].map(([指标, 上证指数, 深证成指, 创业板指]) => ({ 指标, 上证指数, 深证成指, 创业板指 }))
          const breadth = [
            ['A股股票数', '5000'],
            ['A股上涨股票数', '2400'],
            ['A股下跌股票数', '2500'],
            ['A股平盘股票数', '100'],
            ['A股涨停股票数', '40'],
            ['A股跌停股票数', '25'],
            ['A股上涨股票比例(%)', '48.00'],
            ['A股下跌股票比例(%)', '50.00'],
            ['A股涨停股票比例(%)', '0.8'],
            ['A股跌停股票比例(%)', '0.5'],
          ].map(([指标, 数值]) => ({ 指标, 数值 }))
          return Response.json({
            ok: true,
            endpoint: 'market-overview',
            data:
              '> 数据日期 `' +
              date +
              '`（请求日期 2026-12-30，后退至数据日期） · 指标 18 个\nignored market text',
            structured: trade ? points : breadth,
            tables: trade ? [points, [{ 指标: '两市成交额(亿)', 数值: '16457.30' }]] : [breadth],
          })
        }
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
        const pairRequest = url.includes('/v1/kline?') && url.includes('count=2&start=')
        // Dispatch the paired fixture before the generic second-attempt fault.
        if (pairRequest && pairUpstream) {
          // Failure, successful manual retry, then a failed refresh of the same two dates.
          if (attempt === 1 || attempt === 3)
            return Response.json({
              ok: false,
              endpoint: 'kline',
              error: 'test-only upstream detail',
              retry_after_s: attempt === 1 ? 4 : 0,
            })
        } else if (pairRequest && attempt === 2) {
          if (pairDrop) throw Error('test-only interrupted request')
          return Response.json({ ok: true, endpoint: 'kline', data: [] })
        } else if (failOnce) {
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
              volume: data.map((d, i) =>
                i === 0 ? null : i === 1 ? 0 : i === 2 ? Number(d.volume) * 100 : Number(d.volume),
              ),
              amount: data.map((d, i) =>
                i === 0 ? null : i === 1 ? 0 : Number(d.amount) - (i === data.length - 1 ? 18 : 0),
              ),
            },
          })
        }
        if (url.endsWith('sh600667')) data.splice(1, 1)
        if (pairRequest) {
          const query = new URL(url).searchParams
          if (attempt === 3)
            return new Promise<Response>((_, reject) => {
              init?.signal?.addEventListener('abort', () => {
                Object.assign(globalThis, { pairAborted: attempt })
                reject(Error('cancelled'))
              })
            })
          return Response.json({
            ok: true,
            endpoint: 'kline',
            data: ['end', 'start'].map((side, i) => ({
              date: query.get(side),
              open: 24.27,
              high: 24.61,
              low: 23.72,
              last: i === 1 ? 24.005 : 24.17,
            })),
          })
        }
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
    },
    {
      failOnce: failFirst,
      pair: shift,
      problem: factorFault,
      days: dates,
      comparison: compare,
      pairDrop,
      pairUpstream,
      archiveData: archive ? minuteExample() : null,
    },
  )
}
export const requests = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as typeof globalThis & { quoteCalls: string[] }).quoteCalls)
