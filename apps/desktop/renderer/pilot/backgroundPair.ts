// Independently reconstruct each prefix of B-PAIR/1. No serialized relay states.
import { channels, type Channel } from './backgroundLedger'
import { minutes, quote, tape, type Selection } from './backgroundOrder'
import type { Evidence } from './printTiming'
export type Part = `${Channel}-${'accept' | 'proof'}`
export const slots = [0, 45, 74, 75, 100] as const
const parts: Part[] = ['phone-accept', 'phone-proof', 'email-accept', 'email-proof']
function permutations(items: Part[]): Part[][] {
  if (!items.length) return [[]]
  return items.flatMap(p => permutations(items.filter(k => k !== p)).map(order => [p, ...order]))
}
export const alternatives = permutations(parts)
export const indices = alternatives.map((_, i) => i)
export const firstExample = indices.find(
  i => alternatives[i]!.join() === 'phone-proof,phone-accept,email-accept,email-proof',
)!
export const secondExample = indices.find(
  i => alternatives[i]!.join() === 'phone-proof,email-accept,phone-accept,email-proof',
)!
function read(channel: Channel, seen: Part[]) {
  const time = (part: Part) => {
    const i = seen.indexOf(part)
    return i < 0 ? null : slots[i + 1]!
  }
  const accepted = time(`${channel}-accept`)
  const proof = time(`${channel}-proof`)
  const known = accepted === null || proof === null ? null : Math.max(accepted, proof)
  const state =
    known !== null ? 'confirmed' : accepted !== null ? 'accepted' : proof !== null ? 'proof' : 'unknown'
  const delivered = known === null ? null : channel === 'phone' ? 10 : 40
  return { channel, state, accepted, proof, delivered, known } as const
}
export function paired(index: number, count: number, method: Selection) {
  const order = alternatives[index]
  if (
    !order ||
    !Number.isSafeInteger(index) ||
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count > order.length
  )
    throw new Error('只能回看登记过的顺序和步数')
  const seen = order.slice(0, count)
  const states = channels.map(c => read(c, seen))
  const stamps: Evidence[] = states.flatMap(({ channel, known, delivered }) =>
    known === null || delivered === null ? [] : [{ channel, known, delivered }],
  )
  const original = { start: 0, at: tape[0][1], price: tape[0][2], label: '候选报价' } as const
  const rows = minutes.map(wait => ({ wait, ...quote(stamps, method, wait) }))
  return { now: slots[count]!, states, original, rows }
}
