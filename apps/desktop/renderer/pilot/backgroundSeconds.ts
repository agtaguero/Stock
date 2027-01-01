import { channels, type Channel } from './backgroundLedger'
import { minutes, quote } from './backgroundOrder'

const delivery = { phone: 10, email: 40 }
const cancelled = 1500
export const scope = ['single', 'both'] as const
export type Scope = (typeof scope)[number]
export const shifts = ['usual', 'arrival', 'proof'] as const
export type Shift = (typeof shifts)[number]
export const maxExtra = (channel: Channel) => cancelled - delivery[channel]

export function compareSeconds(channel: Channel, use: Scope, extra: number) {
  if (
    !channels.includes(channel) ||
    !scope.includes(use) ||
    !Number.isSafeInteger(extra) ||
    extra < 0 ||
    extra > maxExtra(channel)
  )
    throw Error('仅可调整所选一路直到撤销时刻的整秒')
  const backup: Channel = channel === 'phone' ? 'email' : 'phone'
  const method = use === 'both' ? 'both' : channel
  const zero = delivery[channel]
  const variants = shifts.map(shift => {
    const delivered = zero + (shift === 'arrival' ? extra : 0)
    const known = zero + (shift === 'usual' ? 0 : extra)
    const stamps = channels.map(c =>
      c === channel
        ? { channel, delivered, known }
        : { channel: c, delivered: delivery[c], known: delivery[c] },
    )
    return { shift, delivered, known, stamps }
  })
  const rows = minutes.map(wait => {
    const cells = variants.map(({ stamps, shift, delivered, known }) => ({
      shift,
      delivered,
      known,
      ...quote(stamps, method, wait),
    }))
    // Only the outcome matters. Switching routes may leave the first ask unchanged.
    // If no ask remains, expiry is the next and final possible change.
    const initial = cells[0]!
    const limit = initial.at ?? cancelled
    const covered = use === 'both' && delivery[backup] + wait * 60 < limit
    const changes =
      initial.label === '计划已失效' || covered
        ? null
        : { arrival: limit - zero - wait * 60, proof: limit - zero }
    return { wait, cells, changes, covered }
  })
  return { rows, zero, backup, backupAt: delivery[backup] }
}
