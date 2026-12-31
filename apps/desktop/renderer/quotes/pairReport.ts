import type { QuotePairReport } from '@stock/contracts'
import { checkQuoteFile, integer, localClock, readQuoteFile, reasons } from './fileReport'

const hidden = new Set(['after_cutoff', 'unknown_scope', 'private'])
const sourceReasons = {
  ...reasons,
  after_cutoff: '晚于可用截止',
  private: '私人范围，已排除',
  unknown_scope: '范围未知，已排除',
  duplicate: '同版重发',
  incomplete_event_history: '同刻另有时序不全的记录',
  mixed_precision: '同刻精度变化',
  mixed_scope: '同刻范围变化',
  reported_delay_over_30s: '声明延迟超过 30 秒',
  revision: '选中修订版',
  revision_collision: '同版内容冲突',
  superseded: '已有更新版次',
  tied_availability: '不同事件同时可用',
  unversioned_change: '同刻异值但缺版次',
}
const differences = {
  ...reasons,
  basis_mismatch: '复权口径不同',
  left_different_day: '仅 A 有该交易日',
  left_different_time: '仅 A 有该成交时刻',
  left_no_counterpart: '仅 A 有该证券',
  precision_mismatch: '时间精度不同',
  price_conflict: '可比价格不同',
  reference_mismatch: '昨收基准不同',
  revised: '包含修订记录',
  revised_difference: '修订后价格不同',
  revised_match: '修订后价格相同',
  right_different_day: '仅 B 有该交易日',
  right_different_time: '仅 B 有该成交时刻',
  right_no_counterpart: '仅 B 有该证券',
  same_source: '来源标记相同',
  scope_mismatch: '使用范围不同',
  status_mismatch: '个股状态不同',
}
export const pairReasons: Record<string, string> = { ...sourceReasons, ...differences }

function exact(value: unknown, fields: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = fields.split(' ')
  return Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k))
}

function issueCounts(value: unknown, known: object, max: number) {
  if (!Array.isArray(value) || value.length > Object.keys(known).length) return null
  const result = new Map<string, number>()
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 2) return null
    const [k, n] = entry
    if (typeof k !== 'string' || !Object.hasOwn(known, k) || result.has(k) || !integer(n, 1, max))
      return null
    result.set(k, n)
  }
  return result
}

function consume(keys: unknown, counts: Map<string, number>, prefix = '') {
  if (
    !Array.isArray(keys) ||
    !keys.length ||
    keys.length > counts.size ||
    new Set(keys).size !== keys.length ||
    (prefix && keys.length !== 1)
  )
    return false
  for (const key of keys) {
    const count = counts.get(key)
    if (!count || hidden.has(key)) return false
    if (prefix ? !key.startsWith(prefix) : /^(left|right)_/.test(key)) return false
    counts.set(key, count - 1)
  }
  return true
}

function validFile(file: QuotePairReport['left']) {
  if (!exact(file, 'rows events issues examples')) return false
  const { rows, events, issues, examples } = file
  if (!integer(rows, 1, 20000) || !integer(events, 0, rows)) return false
  const counts = issueCounts(issues, sourceReasons, rows)
  if (!counts || !Array.isArray(examples) || examples.length > 6) return false
  let last = 1
  for (const item of examples) {
    if (
      !Array.isArray(item) ||
      item.length !== 2 ||
      !integer(item[0], last + 1, rows + 1) ||
      !consume(item[1], counts)
    )
      return false
    last = item[0]
  }
  return true
}

export function validPair(
  value: unknown,
  mode: QuotePairReport['mode'],
  cutoff?: string,
): value is QuotePairReport {
  if (
    !exact(
      value,
      'mode cutoff left right aligned price_matches price_conflicts incomparable only_left only_right issues examples observation_days permission_granted independent_sources_verified',
    )
  )
    return false
  const pair = value as QuotePairReport
  const { left, right, aligned, price_matches, price_conflicts, incomparable, examples } = pair
  if (
    pair.mode !== mode ||
    !localClock(pair.cutoff) ||
    (cutoff && localClock(cutoff) !== localClock(pair.cutoff)) ||
    pair.observation_days !== 0 ||
    pair.permission_granted !== false ||
    pair.independent_sources_verified !== false ||
    !validFile(left) ||
    !validFile(right) ||
    !integer(aligned, 0, Math.min(left.events, right.events)) ||
    pair.only_left !== left.events - aligned ||
    pair.only_right !== right.events - aligned ||
    ![price_matches, price_conflicts, incomparable].every(v => integer(v, 0, aligned)) ||
    price_matches + price_conflicts + incomparable !== aligned
  )
    return false
  const sharedIssues = price_conflicts + incomparable
  const total = sharedIssues + pair.only_left + pair.only_right
  const counts = issueCounts(pair.issues, differences, total)
  if (
    !counts ||
    (counts.get('price_conflict') ?? 0) !== price_conflicts ||
    !Array.isArray(examples) ||
    examples.length !== Math.min(total, 6)
  )
    return false
  let a = 0,
    b = 0,
    other = 0
  for (const [key, n] of counts) {
    if (key.startsWith('left_')) a += n
    else if (key.startsWith('right_')) b += n
    else if (n > sharedIssues) return false
    else other += n
  }
  if (a !== pair.only_left || b !== pair.only_right || other < sharedIssues) return false
  const seenLeft = new Set<number>(),
    seenRight = new Set<number>()
  for (const item of examples) {
    if (!Array.isArray(item) || item.length !== 3) return false
    const [l, r, keys] = item
    if (l === null && r === null) return false
    if (l !== null) {
      if (!integer(l, 2, left.rows + 1) || seenLeft.has(l)) return false
      seenLeft.add(l)
    }
    if (r !== null) {
      if (!integer(r, 2, right.rows + 1) || seenRight.has(r)) return false
      seenRight.add(r)
    }
    if (!consume(keys, counts, l === null ? 'right_' : r === null ? 'left_' : '')) return false
  }
  return true
}

export function pairCutoff(text: string) {
  if (!text.trim()) return
  const match = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?$/.exec(text.trim())
  if (match) {
    const fraction = match[3] ? '.' + match[3].padEnd(6, '0') : ''
    const cutoff = match[1] + 'T' + match[2] + fraction + '+08:00'
    if (localClock(cutoff)) return cutoff
  }
  throw new Error('请填写有效的上海时间，例如 2026-02-26 10:01:00，或留空。')
}

export async function inspectPair(
  files: [File, File] | null,
  text: string,
  alive: { current: boolean },
) {
  if (!alive.current) return
  const cutoff = files ? pairCutoff(text) : undefined
  let result: unknown
  if (files) {
    files.forEach(checkQuoteFile)
    const [a, b] = await Promise.all(files.map(readQuoteFile))
    if (!alive.current) return
    result = await window.guanchao.dailyQuotePairs(a, b, cutoff)
  } else {
    result = await window.guanchao.dailyQuotePairSample()
  }
  if (!alive.current) return
  if (!validPair(result, files ? 'local' : 'synthetic', cutoff))
    throw new Error('同刻核对结果格式异常，未显示。')
  return result
}
