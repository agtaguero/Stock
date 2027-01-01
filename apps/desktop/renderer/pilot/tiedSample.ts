// All times are seconds since midnight on one chosen day. Selection happens
// locally. A user file never enters the synthetic alias exercise below.
export type Mark = {
  id: number
  revision: number
  score: number | null
  published: number
  received: number
  available: number
}
export const times = [55199, 55200, 55201] as const
export const providers = ['OpenAI', 'DeepSeek', '通义千问'] as const
export const items = Array.from({ length: 250 }, (_, i) => i + 1)
export const trials = items.slice(0, 32).map(n => n - 1)
export class TableIssue extends Error {}
export function name(id: number, personal: boolean) {
  return (personal ? 'L' : 'TEST') + String(id).padStart(3, '0')
}
export function clock(t: number) {
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
    .map(n => String(n).padStart(2, '0'))
    .join(':')
}
type Member = Mark & { line: number; score: number }
const integer = (value: number, low: number, high: number) =>
  Number.isInteger(value) && value >= low && value <= high
export function at(rows: readonly Mark[], cutoff: number, take = 40) {
  if (!integer(cutoff, 0, 86399) || !integer(take, 1, 250) || !rows.length || rows.length > 2048)
    throw new TableIssue('请核对时刻、名额和记录数。')
  const seen = new Map<number, Map<number, Mark>>()
  const current = new Map<number, Mark & { line: number }>()
  rows.forEach((r, index) => {
    if (
      !integer(r.id, 1, 250) ||
      !integer(r.revision, 1, 9999) ||
      (r.score !== null && !integer(r.score, -1000000, 1000000)) ||
      !integer(r.published, 0, 86399) ||
      !integer(r.received, r.published, 86399) ||
      !integer(r.available, r.received, 86399)
    )
      throw new TableIssue('第 ' + (index + 2) + ' 行的数字或时间顺序有误。')
    if (r.available > cutoff) return
    const versions = seen.get(r.id) ?? new Map<number, Mark>()
    const old = versions.get(r.revision)
    if (old) {
      if (
        old.score !== r.score ||
        old.published !== r.published ||
        old.received !== r.received ||
        old.available !== r.available
      )
        throw new TableIssue('第 ' + (index + 2) + ' 行与同一编号的同版记录有冲突。请检查后重新选表。')
      return
    }
    versions.set(r.revision, r)
    seen.set(r.id, versions)
    if ((current.get(r.id)?.revision ?? 0) < r.revision) current.set(r.id, { ...r, line: index + 2 })
  })
  const ranking = [...current.values()]
    .filter((r): r is Member => r.score !== null)
    .sort((a, b) => b.score - a.score || a.id - b.id)
  const selected = ranking.slice(0, take)
  const byFile = [...ranking].sort((a, b) => b.score - a.score || a.line - b.line)
  const reduce = (a: number, r: Member) => a + r.score
  const sum = selected.reduce(reduce, 0)
  const above = selected.filter(r => r.score * selected.length > sum).length
  const boundary = selected.at(-1)?.score
  return {
    ranking,
    selected,
    take,
    byFile,
    removed: current.size - ranking.length,
    sum,
    above,
    boundary,
    tied: ranking.filter(x => x.score === boundary).length,
    slots: selected.filter(x => x.score === boundary).length,
    benchmark: ranking.map(r => r.id).sort((a, b) => a - b),
  }
}
export type Snapshot = ReturnType<typeof at>

export function compareOrder(view: Snapshot, alt: readonly Member[]) {
  const actual = new Set(view.selected.map(x => x.id))
  const other = new Set(alt.slice(0, view.take).map(x => x.id))
  const replaced = view.selected.filter(r => !other.has(r.id))
  const added = alt.slice(0, view.take).filter(r => !actual.has(r.id))
  return { replaced, added, other }
}

function shuffle<T>(input: readonly T[], seed: number) {
  const copy = [...input]
  for (let tail = copy.length - 1; tail > 0; tail--) {
    seed = (seed * 48271) % 2147483647
    const p = seed % (tail + 1)
    const tmp = copy[tail]
    copy[tail] = copy[p]
    copy[p] = tmp
  }
  return copy
}

export function fixture() {
  const rows: Mark[] = items.map(id => ({
    id,
    revision: 1,
    score: id <= 50 ? 100 : 99,
    published: 54000,
    received: 54002,
    available: 54005,
  }))
  for (const [id, score] of [
    [1, null],
    [7, 98],
    [240, 101],
  ] as const)
    rows.push({ id, revision: 2, score, published: 55194, received: 55195, available: 55200 })
  rows.push({ ...rows[0] })
  for (const [id, revision, score] of [
    [1, 3, 102],
    [240, 3, 100],
    [250, 2, 101],
  ] as const)
    rows.push({ id, revision, score, published: 55199, received: 55200, available: 55201 })
  return rows
}

// Public, reproducible teaching labels. They do not hide real identities.
export function demo(stop: number, trial: number, provider: number) {
  if (!integer(stop, 0, 2) || !integer(trial, 0, 31) || !integer(provider, 0, 2))
    throw new TableIssue('未登记的样本。')
  const local = at(shuffle(fixture(), 11 + trial), times[stop])
  const base = 10000 + (stop * 3 + provider) * 8000 + trial * 250
  const aliases = shuffle(
    items.map(i => base + i - 1),
    base,
  )
  const label = (id: number) => aliases[id - 1]
  const byAlias = [...local.ranking].sort((a, b) => b.score - a.score || label(a.id) - label(b.id))
  const question = local.selected
    .map(r => ({ label: 'N' + label(r.id), score: r.score }))
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))
  return { local, byAlias, question, stop, trial, provider }
}
export type Demo = ReturnType<typeof demo>
