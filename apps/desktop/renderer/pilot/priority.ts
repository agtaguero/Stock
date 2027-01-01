// Read-only, local outputs of 676 dual-window trials. No provider calls.
import archive from '../../../../docs/evidence/p2/cloud-priority.json'

export const groups = ['全部固定', '仅公共整理', '整理与额外探索', '整理、额外探索与提取'] as const
export const labels: Record<number, string> = {
  1: '公共整理',
  2: 'D 额外探索',
  3: '受控对照',
  4: 'B 经理',
  11: '总监',
  12: '普通提取',
  13: '持仓复核',
}
export const units: Record<number, number> = { 1: 1, 2: 2, 3: 1, 4: 2, 11: 2, 12: 1, 13: 1 }

export function priority(short: number, week: number, policy: number) {
  if (
    ![short, week].every(n => Number.isInteger(n) && n >= 0 && n <= 12) ||
    !Number.isInteger(policy) ||
    policy < 0 ||
    policy >= groups.length
  )
    throw Error('超出已核对的额度范围')
  const cap = Math.min(short, week)
  const group = archive.groups[policy]!
  const result = group.caps[cap]!
  const fixed = archive.groups[0]!.caps[cap]!
  const table = [4, 3, 1, 2, 12].map(id => ({
    id,
    name: labels[id],
    used: units[id],
    allow: group.optional.includes(id),
    moved: result.released.find(([n]) => id === n)?.[1] ?? null,
  }))
  const reclaimed = table.reduce((sum, r) => sum + (r.moved === null ? 0 : r.used), 0)
  const needed = result.admitted.reduce((sum, id) => sum + units[id], 0)
  if (
    result.held !== 7 - reclaimed + needed ||
    table.some(r => !r.allow && r.moved !== null) ||
    (result.admitted.length > 0 && result.held > cap)
  )
    throw Error('预留与让位记录不符')
  return {
    cap,
    table,
    needed,
    reclaimed,
    held: result.held,
    balance: cap - result.held,
    received: result.admitted,
    fixed: fixed.admitted,
  }
}
