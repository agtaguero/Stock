import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  bookBytes,
  bookHeader,
  bookRows,
  bookTime,
  parseBook,
  readBook,
} from '../../apps/desktop/renderer/quotes/bookInput'
import {
  clockLabel,
  replayBook,
  samplePlan,
  type PlanText,
} from '../../apps/desktop/renderer/quotes/bookDelay'
import demo from '../../apps/desktop/renderer/quotes/book-template.csv?raw'

const now = Date.parse('2026-03-28T00:00:00+08:00')
const bytes = (text: string) => new TextEncoder().encode(text)
const load = async (csv: string) => (await parseBook(bytes(csv), now))!
const [header, ...rows] = demo.trim().split(/\r?\n/)
const table = (...records: string[]) => [header, ...records].join('\n')
const quote = (at: string, visible = at, bid = '2039', ask = '2040', status = 'trading') =>
  ['Q1', '600000.SH', '2026-03-27', at, at, visible, visible, bid, ask, status, 'raw'].join(',')
async function compare(csv: string, data: Partial<PlanText> = {}) {
  return replayBook(await load(csv), { ...samplePlan, ...data }, 'first')
}
const at = (text: string) => bookTime(text)!
afterEach(() => {
  vi.restoreAllMocks()
})

describe('离线单日盘口文件', () => {
  it('仅接受声明字段，支持 BOM、整列引号、换列、倒序和三种精度', async () => {
    expect(header).toBe(bookHeader)
    const reversed = [header, ...rows.slice().reverse()]
      .map(line =>
        line
          .split(',')
          .reverse()
          .map(c => '"' + c + '"')
          .join(','),
      )
      .join('\r\n')
    const result = await load('\uFEFF' + reversed + '\r\n')
    expect(result).toMatchObject({ symbol: 'TEST19', date: '2026-03-27', precision: 0 })
    expect(result.items.map(row => row.line)).toEqual([8, 7, 6, 5, 4, 3, 2])
    for (const [value, precision] of [
      ['09:30:01', 0],
      ['09:30:01.003', 3],
      ['09:30:01.003001', 6],
    ] as const) {
      const data = await load(table(quote(value)))
      expect(data.precision).toBe(precision)
      expect(clockLabel(data.items[0].event, precision)).toBe(value)
    }
    expect(clockLabel(null)).toBe('—')
  })

  it.each([
    ['', '空'],
    [header, '1 至'],
    [demo + '\n', '第 9 行'],
    ['source,symbol\nsecret,secret', '11 列'],
    [demo.replace('bid_fen', 'last_fen'), '表头'],
    [demo.replace('bid_fen', 'ask_fen'), '表头'],
    [demo.replace('source', 'account'), '表头'],
    [demo.replace('DEMO', '=bad'), '短代号'],
    [demo.replace('TEST19', '000001.SH'), '后缀'],
    [demo.replace('TEST19', '600000'), '后缀'],
    [demo.replaceAll('2026-03-27', '2026-03-28'), '早于'],
    [demo.replaceAll('2026-03-27', '2026-02-19'), '开市日'],
    [demo.replaceAll('2026-03-27', '2026-02-30'), '开市日'],
    [demo.replaceAll('2026-03-27', '2024-12-31'), '开市日'],
    [demo.replace('TEST19', '600000.SH'), '不一致'],
    [demo.replace('2026-03-27', '2026-03-26'), '不一致'],
    [demo.replace('DEMO', 'q2'), '不一致'],
    [demo.replace('raw', 'qfq'), '原价'],
    [demo.replace('trading', 'traded'), '状态'],
    [demo.replace('2040', '0'), '正整数'],
    [demo.replace('2040', '2e3'), '正整数'],
    [demo.replace('2040', '2040.0'), '正整数'],
    [demo.replace('2040', '1000000000'), '正整数'],
    [demo.replace('2040', '"2040'), '引号'],
    [demo.replace('09:30:01', '09:30:01.00'), '精度'],
    [demo.replace('09:30:01', '09:30:01.010'), '精度'],
    [demo.replace('09:30:01', '09:30:02'), '倒置'],
    [demo.replace('09:30:01', ''), '完整'],
    [demo.replace('09:30:01', '24:00:00'), '完整'],
    [demo.replace('09:30:01', '09:60:00'), '完整'],
    [demo.replace('09:30:01', '09:30:60'), '完整'],
    [demo.replace('09:30:01', '09:30:00Z'), '完整'],
    [demo.replace('DEMO', 'x'.repeat(400)), '过长'],
    [header + '\n' + (rows[0] + '\n').repeat(bookRows + 1), '20,000'],
  ])('拒绝不合格输入 %#，不回显内容', async (csv, reason) => {
    const caught = await load(csv).catch(e => String(e))
    expect(caught).toContain(reason)
    expect(caught).not.toContain('secret')
    expect(caught).not.toContain('TEST19')
  })

  it('同一上海日不能用于历史复盘，出错不打印内容', async () => {
    await expect(parseBook(bytes(demo), now - 1)).rejects.toThrow('早于今天')
    await expect(parseBook(new Uint8Array([0xff, 0xab]), now)).rejects.toThrow('UTF-8')
    await expect(parseBook(new Uint8Array(bookBytes + 1), now)).rejects.toThrow('4 MiB')
  })

  it('不读取错选、过大或空文件。关闭后拒收迟到结果，按批中止大表', async () => {
    for (const file of [
      new File(['a'], 'x.md'),
      new File([], 'x.csv'),
      new File([new ArrayBuffer(bookBytes + 1)], 'x.csv'),
    ]) {
      const read = vi.spyOn(file, 'arrayBuffer')
      await expect(readBook(file, () => true)).rejects.toThrow('CSV')
      expect(read).not.toHaveBeenCalled()
    }
    const file = new File([demo], 'never-shown.CSV')
    const closedRead = vi.spyOn(file, 'arrayBuffer')
    expect(await readBook(file, () => false)).toBeNull()
    expect(closedRead).not.toHaveBeenCalled()
    closedRead.mockRestore()
    let active = true
    const late = readBook(file, () => active)
    active = false
    expect(await late).toBeNull()
    expect(await readBook(file, () => true)).not.toHaveProperty('name')
    const read = vi.spyOn(file, 'arrayBuffer').mockResolvedValueOnce(new ArrayBuffer(4))
    await expect(readBook(file, () => true)).rejects.toThrow('大小')
    read.mockRestore()
    active = true
    const massive = parseBook(bytes(table(...Array(1500).fill(rows[0]))), now, () => active)
    active = false
    expect(await massive).toBeNull()
  })
})

describe('先确定送达，再按起点之后首个合格盘口核对', () => {
  it('复现 B-TEST，并逐项解释为何跳过迟到的好价格和超限价的记录', async () => {
    const result = await compare(demo)
    expect(result.receipt).toEqual({ route: '手机', at: at('09:30:10') })
    expect(result.rows.map(row => row.price)).toEqual([2040, 2045, 2036, 2048, null])
    expect(result.rows.map(row => clockLabel(row.from))).toEqual([
      '09:30:00',
      '09:31:10',
      '09:35:10',
      '09:45:10',
      '10:00:10',
    ])
    expect(result.rows[1].excluded).toEqual({
      start: { count: 2, line: 2 },
      limit: { count: 1, line: 4 },
    })
    expect(result.rows[4].state).toBe('计划已失效')
    expect((await compare(table(...rows.slice().reverse()))).rows.map(r => r.price)).toEqual(
      result.rows.map(r => r.price),
    )
  })

  it('比较四种送达口径，手机与邮件同秒时单独说明，本人查看不补送达', async () => {
    const book = await load(demo)
    const email = replayBook(book, samplePlan, 'email')
    expect(email.rows.map(r => r.price)).toEqual([2040, 2036, 2048, null, null])
    expect(email.rows[3].state).toBe('无合格报价')
    expect(email.rows[3].excluded.stop?.count).toBe(1)
    expect(replayBook(book, samplePlan, 'phone').rows).toEqual(
      replayBook(book, samplePlan, 'first').rows,
    )
    const none = replayBook(book, { ...samplePlan, seen: '09:31:10' }, 'none')
    expect(none.rows.slice(1, 5).every(row => row.from === null && row.state === '送达未证实')).toBe(
      true,
    )
    expect(none.rows[5]).toMatchObject({ price: 2045, label: '本人查看' })
    expect(replayBook(book, { ...samplePlan, phone: '' }, 'first').rows).toEqual(email.rows)
    expect(replayBook(book, { ...samplePlan, phone: '' }, 'phone').rows).toHaveLength(5)
    expect(
      replayBook(book, { ...samplePlan, phone: samplePlan.email }, 'first').receipt.route,
    ).toContain('同秒')
    expect(
      (await compare(demo, { phone: '23:59:59', email: '' })).rows
        .slice(1)
        .map(r => clockLabel(r.from))[0],
    ).toBe('次日 00:00:59')
  })

  it('卖出只看买一，买入只看卖一。早于生效、同秒和到期时刻都不参与', async () => {
    const file = table(
      quote('09:29:59'),
      quote('09:30:00'),
      quote('09:30:01'),
      quote('09:30:02', '09:30:02', '2040', '2041'),
      quote('09:30:03', '09:30:04', '2050', '2051'),
    )
    const sell = (await compare(file, { side: 'sell', limit: '20.40', stop: '09:30:04' })).rows[0]
    expect(sell).toMatchObject({
      price: 2040,
      item: { line: 5 },
      excluded: { limit: { count: 1 }, start: { count: 2 } },
    })
    expect((await compare(file, { limit: '20.40' })).rows[0].item?.line).toBe(4)
    const miss = (await compare(file, { side: 'sell', limit: '20.41', stop: '09:30:04' })).rows[0]
    expect(miss.state).toBe('无合格报价')
    expect(miss.excluded.stop?.count).toBe(1)
    const stop = (await compare(file, { stop: '09:31:10' })).rows[1]
    expect(stop.state).toBe('计划已失效')
  })

  it('午休、竞价、停牌、状态不明、交叉、单边和错序逐项分开', async () => {
    const file = table(
      quote('09:31:00', '09:31:00', '', ''),
      quote('09:31:01', '09:31:01', '2001', '2001'),
      quote('09:31:02', '09:31:02', '2042', '2041'),
      quote('09:31:03', '09:31:03', '2039', '2040', 'halted'),
      quote('09:31:04', '09:31:04', '2039', '2040', 'unknown'),
      quote('09:31:03', '09:31:05', '2039', '2040', 'halted'),
      quote('09:31:03', '09:31:06'),
      quote('09:31:01', '09:31:07', '2001', '2001'),
      quote('09:31:00', '09:31:08'),
      quote('09:30:59', '09:31:09'),
      quote('11:29:59', '11:30:00'),
      quote('11:50:00'),
      quote('14:57:00'),
    )
    const result = (await compare(file, { stop: '15:00:00' })).rows[0]
    expect(result.state).toBe('无合格报价')
    expect(result.excluded).toMatchObject({
      status: { count: 2 },
      missing: { count: 1 },
      crossed: { count: 2 },
      repeat: { count: 2 },
      conflict: { count: 2 },
      older: { count: 1 },
      session: { count: 3 },
    })
    expect((await compare(file + '\n' + quote('13:00:00'), { stop: '15:00:00' })).rows[0].price).toBe(
      2040,
    )
  })

  it('时差上界含文件精度，三个整秒的差额无法证明不超过三秒', async () => {
    const sec = table(quote('09:30:01', '09:30:04'), quote('09:30:05', '09:30:07'))
    expect((await compare(sec)).rows[0]).toMatchObject({
      price: 2040,
      excluded: { stale: { count: 1 } },
    })
    const fine = table(
      quote('09:30:00.999999'),
      quote('09:30:01.000001', '09:30:04.000002'),
      quote('09:30:04.000003', '09:30:07.000003'),
    )
    expect((await compare(fine)).rows[0]).toMatchObject({
      item: { line: 4 },
      excluded: { start: { count: 1 }, stale: { count: 1 } },
    })
    const milli = table(quote('09:30:01.001', '09:30:04.001'), quote('09:30:05.001', '09:30:08.000'))
    expect((await compare(milli)).rows[0].item?.line).toBe(3)
  })

  it('同刻冲突后，迟来的重报不能改变后一组新盘口的资格', async () => {
    const a = quote('09:30:01', '09:30:02', '2011', '2012')
    const b = quote('09:30:01', '09:30:02', '2021', '2022')
    const c = quote('09:30:01', '09:30:03', '2011', '2012')
    const d = quote('09:30:03')
    for (const first of [
      [a, b],
      [b, a],
    ]) {
      for (const second of [
        [c, d],
        [d, c],
      ]) {
        const result = (await compare(table(...first, ...second))).rows[0]
        expect(result.price).toBe(2040)
      }
    }
  })

  it('同刻首次可用的冲突不按文件顺序挑价格，原样重传不算第二次', async () => {
    const x = quote('09:30:01', '09:30:02', '2020', '2021')
    const y = quote('09:30:01', '09:30:02', '2030', '2031')
    const z = quote('09:30:02', '09:30:02')
    for (const pair of [
      [x, y],
      [y, x],
      [x, z],
      [z, x],
    ]) {
      const result = (await compare(table(...pair, quote('09:30:03')))).rows[0]
      expect(result.item?.line).toBe(4)
      expect(result.excluded.ambiguous).toBeDefined()
    }
    expect((await compare(table(x, x))).rows[0].price).toBe(2021)
    expect((await compare(table(x, quote('09:30:01', '09:30:03', '2000', '2001')))).rows[0].price).toBe(
      2021,
    )
  })

  it.each([
    { start: '09:29:59' },
    { start: '11:30:00' },
    { start: '14:57:00' },
    { start: '' },
    { stop: '09:30:00' },
    { stop: '15:00:01' },
    { limit: '-1' },
    { limit: '0' },
    { limit: '0.00' },
    { limit: '0.009' },
    { limit: '1e1' },
    { limit: '10000000' },
    { phone: '09:29:59' },
    { email: '9:30:00' },
    { seen: '09:30:00.000' },
  ])('拒绝错误或倒置的手工参数 %#', async overrides => {
    await expect(compare(demo, overrides)).rejects.toThrow()
  })
})
