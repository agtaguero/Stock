import { describe, it, expect } from 'vitest'
import { homeSnapshotAllowed, snapshotFailure } from '../../apps/desktop/renderer/quotes/snapshotReply'
import { snapshotReview, snapshotUpdate } from '../../apps/desktop/renderer/quotes/snapshotReview'
import type { QuoteIssue, StockSnapshot } from '@stock/contracts'

describe('个人首页手查单只快照', () => {
  const symbol = '600667.SH'
  it('只能查当前页的完整沪深代码，不按前缀或前一页选取', () => {
    const page = ['300017.SZ', symbol]
    for (const code of page) expect(homeSnapshotAllowed(page, code)).toBe(true)
    for (const s of [
      '',
      '600667',
      '600667.SH ',
      'sh600667',
      '600667.SZ',
      '300017.SH',
      '600000.SH',
      '600667.SH,300017.SZ',
      '000001.SH',
      '600667.SH?raw=true',
    ]) {
      expect(homeSnapshotAllowed(page, s)).toBe(false)
      if (s !== '600000.SH') expect(homeSnapshotAllowed([s], s)).toBe(false)
    }
    expect(homeSnapshotAllowed(undefined, symbol)).toBe(false)
    expect(homeSnapshotAllowed([], symbol)).toBe(false)
  })
  it('连接阶段和服务提示使用固定字段，不显示错误正文', () => {
    expect(snapshotFailure({ ok: false, issue: 'empty' })).toContain('没有提供这只股票的快照')
    const raw = {
      ok: false as const,
      issue: 'network' as const,
      connection: { source: 'wmshare' as const, reason: 'dns' as const },
      message: 'private endpoint example',
    }
    expect(snapshotFailure(raw)).toContain('赢麻了开放平台 · 未能解析')
    const kinds: QuoteIssue[] = [
      'symbol',
      'clock',
      'busy',
      'limit',
      'timeout',
      'network',
      'cancelled',
      'upstream',
      'unavailable',
      'empty',
      'format',
    ]
    for (const issue of kinds) {
      const text = snapshotFailure({ ...raw, issue, connection: undefined })
      expect(text).toContain('赢麻了开放平台')
      expect(text).not.toMatch(/private|example|undefined/)
    }
  })
  it('原行情未返回、来源不符或日期早于已见快照时不相互替代', () => {
    const s: StockSnapshot = {
      source: 'wmshare/snapshot',
      symbol,
      date: '2026-12-30',
      sampledLabel: false,
      special: null,
      suspended: true,
      closeFen: null,
      shares: null,
      amountFen: null,
      requestedAt: 20,
      receivedAt: 30,
      checkedAt: 31,
    }
    expect(snapshotReview(s, undefined)).toBeNull()
    expect(snapshotUpdate(s, symbol)).toBe('')
    expect(snapshotUpdate(s, '000001.SZ')).toContain('不符')
    expect(snapshotUpdate({ ...s, requestedAt: 32 }, symbol, s)).toContain('时间')
    expect(
      snapshotUpdate(
        { ...s, date: '2026-12-29', requestedAt: 33, receivedAt: 34, checkedAt: 35 },
        symbol,
        s,
      ),
    ).toContain('早于上次')
    expect(snapshotUpdate({ ...s, requestedAt: 31, receivedAt: 32, checkedAt: 33 }, symbol, s)).toBe('')
  })
})
