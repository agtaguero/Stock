export const arrivalSeconds = [154, 156, 157, null] as const
export type Stamp = (typeof arrivalSeconds)[number]
export type Disposition = 'sign' | 'skip' | 'stop'

export function challenge(stamps: readonly Stamp[], at: number, action: Disposition) {
  if (
    stamps.length !== 4 ||
    stamps.some(t => !arrivalSeconds.includes(t)) ||
    !Number.isInteger(at) ||
    at < 153 ||
    at > 160 ||
    !['sign', 'skip', 'stop'].includes(action)
  )
    throw new RangeError('C 队演练时刻或签署选择不在本轮范围内')
  const [lead, usage, counter, report] = stamps.map(t => (t !== null && t <= at ? t : null))
  const sealed = (x: number | null, y: number | null) =>
    x !== null && y !== null ? Math.max(x, y) : null
  const a = sealed(lead, usage)
  const c = sealed(counter, report)
  const both = sealed(a, c)
  const issued = both !== null && both < at ? both + 1 : null
  const reviewed = issued !== null && issued < at ? issued + 1 : null
  const signed =
    reviewed !== null && reviewed < at && reviewed < 159 && action !== 'skip' ? reviewed + 1 : null
  const settled = Number(usage !== null) + Number(report !== null) + Number(reviewed !== null)
  const calls = 2 + Number(issued !== null)
  const pending = calls - settled
  const usable = at === 160 && signed !== null && action === 'sign'
  return {
    issued,
    usable,
    calls,
    record: { sealed: [a, c, reviewed], signed, settled, pending, available: 15 - calls },
  }
}
