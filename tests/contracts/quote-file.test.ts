import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QuoteEvidence } from '@stock/contracts'
import { inspectLocalFile, validReport } from '../../apps/desktop/renderer/quotes/fileReport'

const report: QuoteEvidence = {
  file_received_at: '2026-02-26T15:10:00.100000+08:00',
  file_checked_at: '2026-02-26T15:10:00.123456+08:00',
  symbols: 2,
  sources: 1,
  rows: 2,
  complete_rows: 1,
  max_reported_delay_us: 345001,
  issues: [['missing_pre_close_fen', 1]],
  examples: [[3, ['missing_pre_close_fen']]],
}

afterEach(() => vi.unstubAllGlobals())

describe('仅本机的行情核对', () => {
  it('接收完整、部分完整及全部有缺项的汇总', () => {
    expect(validReport(report)).toBe(true)
    expect(
      validReport({ ...report, complete_rows: 2, issues: [], examples: [], max_reported_delay_us: 0 }),
    ).toBe(true)
    expect(
      validReport({
        ...report,
        complete_rows: 0,
        max_reported_delay_us: null,
        issues: [['halted', 2]],
        examples: [
          [2, ['halted']],
          [3, ['halted']],
        ],
      }),
    ).toBe(true)
  })
  it('拒绝不一致的总数、不完整的行号、未知内容和错误时钟', () => {
    for (const change of [
      { rows: 0 },
      { rows: 20001 },
      { symbols: 3 },
      { sources: false },
      { complete_rows: 3 },
      { max_reported_delay_us: null },
      { max_reported_delay_us: Number.MAX_SAFE_INTEGER + 1 },
      { file_received_at: 'bad' },
      { file_received_at: '2026-02-26' },
      { file_received_at: '2026-02-26T15:10:00.123457+08:00' },
      { file_checked_at: '2026-02-26T15:00:00+08:00' },
      { issues: [['private', 1]] },
      { issues: [['valueOf', 1]] },
      { issues: [['missing_pre_close_fen', 2]] },
      {
        issues: [
          ['missing_pre_close_fen', 1],
          ['missing_pre_close_fen', 1],
        ],
      },
      { examples: [] },
      { examples: [[1, ['missing_pre_close_fen']]] },
      { examples: [[2, ['private']]] },
      { examples: [[3, ['unknown_status']]] },
      { examples: [[3, []]] },
    ])
      expect(validReport({ ...report, ...change })).toBe(false)
  })
  it('只将明确选择的原始字节交给本机核对，不附带文件名或查询代码', async () => {
    const audit = vi.fn().mockResolvedValue(report)
    vi.stubGlobal('window', { guanchao: { dailyQuoteEvidence: audit } })
    const file = new File(['sample'], 'private.csv')
    expect(await inspectLocalFile(file, { current: true })).toBe(report)
    expect(audit).toHaveBeenCalledTimes(1)
    expect(audit.mock.calls[0]).toEqual([new TextEncoder().encode('sample')])
    audit.mockResolvedValue({ ...report, issues: [['private', 10]] })
    await expect(inspectLocalFile(file, { current: true })).rejects.toThrow('本机行情核对结果格式异常')
  })
  it('选错格式、空文件或超限时不读内容，收起后不提交迟到的读取结果', async () => {
    const audit = vi.fn()
    vi.stubGlobal('window', { guanchao: { dailyQuoteEvidence: audit } })
    for (const file of [
      new File([], 'empty.csv'),
      new File(['other'], 'other.json'),
      new File([new ArrayBuffer(4194305)], 'large.csv'),
    ]) {
      const read = vi.spyOn(file, 'arrayBuffer')
      await expect(inspectLocalFile(file, { current: true })).rejects.toThrow()
      expect(read).not.toHaveBeenCalled()
    }
    const file = new File(['a'], 'quote.CSV')
    const alive = { current: true }
    const pending = inspectLocalFile(file, alive)
    alive.current = false
    expect(await pending).toBeUndefined()
    expect(audit).not.toHaveBeenCalled()
  })
})
