import type { IncomeReview } from '@stock/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeIncomeReply, readIncome } from './incomeReply'

const row = {
  line: 2,
  symbol: '300001.SZ',
  period: '2024-12-31',
  report: 1,
  industry: null,
  announced: null,
  actual: '2025-04-26',
  update: null,
  profit_unit: '万元',
  eps_unit: '元/股',
  parent: '-9007199254740993.000000000001',
  total: null,
  minority: '0',
  basic: '0.71',
  diluted: null,
  residual: null,
} as const
const response: IncomeReview = { format: 'disclosure', duplicates: 0, entries: [row] }
describe('local income replies', () => {
  it('keeps exact decimal strings, units and missing numbers', () => {
    expect(decodeIncomeReply(JSON.stringify(response))).toEqual(response)
  })
  it('accepts up to the file limit including duplicate lines', () => {
    const data = { ...response, duplicates: 1999 }
    expect(decodeIncomeReply(JSON.stringify(data))).toEqual(data)
    const full = {
      ...response,
      entries: Array.from({ length: 2000 }, (_, i) => ({ ...row, line: i + 2 })),
    }
    expect(decodeIncomeReply(JSON.stringify(full)).entries).toHaveLength(2000)
  })
  it.each([
    null,
    { detail: 'PRIVATE_TEXT' },
    { ...response, format: 'xls' },
    { ...response, duplicates: -1 },
    { ...response, duplicates: 2000 },
    { ...response, duplicates: 0.5 },
    { ...response, entries: [] },
    { ...response, entries: [null] },
    { ...response, entries: [{ ...row, actual: undefined }] },
    { ...response, entries: [{ ...row, parent: 1.25 }] },
    { ...response, entries: [{ ...row, profit_unit: 'toString' }] },
    { ...response, entries: [{ ...row, eps_unit: '元' }] },
    { ...response, entries: [{ ...row, line: '2' }] },
  ])('rejects an incomplete or changed response (%#)', invalid => {
    expect(() => decodeIncomeReply(JSON.stringify(invalid))).toThrow(
      /^本机利润表响应无效，请重新核对。$/,
    )
  })
  it('does not quote private text on parse failure', () => {
    expect(() => decodeIncomeReply('{"row":PRIVATE_TEXT')).toThrow(/^本机利润表响应无效，请重新核对。$/)
  })
})

describe('reading either file in a disposable window', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('interprets an active local result exactly once without sending the file name', async () => {
    const review = vi.fn().mockResolvedValue(JSON.stringify(response))
    vi.stubGlobal('window', { guanchao: { incomeReview: review } })
    const value = await readIncome(new File(['TEST'], 'private-name'), { current: true })
    expect(value).toEqual(response)
    expect(review).toHaveBeenCalledExactlyOnceWith(new TextEncoder().encode('TEST'))
  })
  it('leaves a file untouched if the panel is gone and ignores a late read', async () => {
    const review = vi.fn()
    vi.stubGlobal('window', { guanchao: { incomeReview: review } })
    const file = new File(['DATA'], 'demo')
    const active = { current: false }
    const bytes = vi.spyOn(file, 'arrayBuffer')
    expect(await readIncome(file, active)).toBeUndefined()
    expect(bytes).not.toHaveBeenCalled()
    active.current = true
    const pending = readIncome(file, active)
    active.current = false
    await expect(pending).resolves.toBeUndefined()
    expect(review).not.toHaveBeenCalled()
  })
  it('skips decoding after the panel closes during service work', async () => {
    const active = { current: true }
    const review = vi.fn(async () => {
      active.current = false
      return 'invalid reply'
    })
    vi.stubGlobal('window', { guanchao: { incomeReview: review } })
    await expect(readIncome(new File(['TEST'], 'demo'), active)).resolves.toBeUndefined()
    expect(review).toHaveBeenCalledOnce()
  })
  it('does not turn a service error into a parse error', async () => {
    const review = vi.fn().mockRejectedValue(new Error('服务已切换'))
    vi.stubGlobal('window', { guanchao: { incomeReview: review } })
    await expect(readIncome(new File(['TEST'], 'demo'), { current: true })).rejects.toThrow('服务已切换')
  })
})
