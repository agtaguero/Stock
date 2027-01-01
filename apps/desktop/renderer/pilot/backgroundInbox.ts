import snapshots from '../../../../docs/evidence/p2/inbox-order.json'
import type { Channel } from './backgroundLedger'

export const modes = {
  delayed: '旧委托晚到',
  normal: '正常先后',
  simultaneous: '三条同秒',
  lateProof: '证明迟到',
  resubscribe: '邮件退订再订',
} as const
export type Mode = keyof typeof modes
type Item = keyof typeof snapshots.examples
const deadline: Record<Item, number> = {
  'B1-P1': 0,
  'B1-O1': 960,
  'B1-F2': 1500,
  'B1-C1': 1560,
  'B1-C1-R2': 5160,
}
export const sides = { recipient: '收件端', sender: '后台获证' } as const
export type Side = keyof typeof sides
const valid = (id: string): id is Item => Object.hasOwn(deadline, id)

export function reading(mode: Mode, ch: Channel, n: number, side: Side) {
  if (
    !Number.isInteger(n) ||
    n < -60 ||
    n > 5160 ||
    !Object.hasOwn(modes, mode) ||
    !Object.hasOwn(sides, side) ||
    (ch !== 'phone' && ch !== 'email')
  )
    return null
  const r = snapshots.scenarios[mode][ch]
  const saved = r.tracks[side].findLast(k => k.second <= n)?.view
  if (!saved) return null
  const ids = new Set<Item>()
  const seen: { id: Item; got: number; known: number | null }[] = []
  for (const { item, got, known } of r.arrivals) {
    if ((side === 'sender' ? known : got) > n) continue
    if (
      !valid(item) ||
      !Number.isInteger(got) ||
      !Number.isInteger(known) ||
      got < snapshots.examples[item].start ||
      known < got ||
      ids.has(item)
    )
      return null
    ids.add(item)
    seen.push({ id: item, got, known: known > n ? null : known })
  }
  const selected = seen.reduce<null | Item>(
    (pick, v) =>
      !pick || snapshots.examples[v.id].start > snapshots.examples[pick].start ? v.id : pick,
    null,
  )
  const original = seen.find(v => v.id === 'B1-O1')
  const proof = !!original && original.got < 960 && original.known !== null
  const parent = seen.find(v => v.id === 'B1-C1')?.known
  if (selected === 'B1-C1-R2' && (parent == null || parent > 1560)) return null
  const withdrawn = r.stop !== null && n >= r.stop
  const state = withdrawn
    ? 'withdrawn'
    : selected === null
      ? 'empty'
      : n >= deadline[selected]
        ? 'expired'
        : 'current'
  const current = state === 'current' ? selected : null
  if (
    saved.state !== state ||
    saved.current !== current ||
    saved.visible !== seen.length ||
    saved.proven !== seen.filter(k => k.known !== null).length ||
    saved.origin !== proof
  )
    return null
  // Sorting below is purely for reading history. Arrival time must never replace
  // the plan's sequence when determining which revision is current.
  const history = seen.sort(
    (a, b) =>
      (side === 'recipient' ? b.got - a.got : (b.known ?? 0) - (a.known ?? 0)) ||
      snapshots.examples[b.id].start - snapshots.examples[a.id].start,
  )
  const ex = current ? snapshots.examples[current] : null
  return {
    state,
    current,
    proof,
    history,
    title: ex?.title ?? '',
    body: ex ? (ch === 'email' ? ex.text : ex.phone) : '',
    mail: ch === 'email' ? (ex?.mail ?? '') : '',
  } as const
}
