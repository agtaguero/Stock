import { editions } from '../../../../docs/evidence/p2/earnings-review.json'

export const arrivals = [140, 158, 159, null] as const
export type Arrival = (typeof arrivals)[number]
export type Action = 'sign' | 'skip' | 'stop'
export type Evidence = ReturnType<typeof earnings>
export function earnings(stamps: readonly Arrival[], time: number, action: Action) {
  if (
    !Number.isInteger(time) ||
    time < 99 ||
    time > 180 ||
    stamps.length !== 4 ||
    !Array.from(stamps).every(x => arrivals.includes(x)) ||
    !['sign', 'skip', 'stop'].includes(action)
  )
    throw Error('未知的复盘时刻或岗位')
  const available = time < 100 ? 0 : time < 120 ? 1 : time < 128 ? 0 : time < 180 ? 2 : 0
  const document = available === 0 ? null : editions[available - 1]
  const evidence = document?.values ?? null
  const quarter = evidence?.slice(4).map((amount, i) => amount - evidence[i]) ?? null
  const seen = stamps.map(s => (s !== null && s <= time ? s : null))
  const pair = (i: number) => {
    const first = seen[i],
      second = seen[i + 1]
    return first === null || second === null ? null : Math.max(first, second)
  }
  const research = pair(0),
    counter = pair(2)
  const earliest = research !== null && counter !== null ? Math.max(research, counter) + 1 : null
  const signed =
    earliest !== null && earliest < 160 && earliest <= time && action !== 'skip' ? earliest : null
  const publish = !!signed && time >= 160 && action !== 'stop' && available === 2
  const teamCalls = (time >= 103 ? 2 : 0) + (time >= 131 ? 2 : 0)
  const teamBilled = (time >= 104 ? 2 : 0) + Number(seen[1] !== null) + Number(seen[3] !== null)
  const labCalls = Number(time >= 101) + Number(time >= 129)
  const labBilled = Number(time >= 102) + Number(time >= 130)
  // No financial inference is published at a partial, revoked or withdrawn cut.
  const check =
    publish && quarter
      ? {
          cash: 10 * quarter[3] - quarter[0],
          difference: quarter[1] - quarter[2],
          regular: quarter[1] - 5 * (quarter[1] - quarter[2]),
          keep:
            quarter[1] > 0 && quarter[0] > 0
              ? 10 * quarter[3] >= quarter[0] && 5 * (quarter[1] - quarter[2]) <= quarter[1]
              : null,
        }
      : null
  const issue:
    | 'unseen'
    | 'withdrawn'
    | 'original'
    | 'partial'
    | 'waiting'
    | 'stopped'
    | 'missing'
    | 'late'
    | 'skipped'
    | 'published' =
    time < 100
      ? 'unseen'
      : time === 180
        ? 'withdrawn'
        : available === 1
          ? 'original'
          : !available
            ? 'partial'
            : time < 160
              ? 'waiting'
              : action === 'stop'
                ? 'stopped'
                : earliest === null
                  ? 'missing'
                  : earliest >= 160
                    ? 'late'
                    : action === 'skip'
                      ? 'skipped'
                      : 'published'
  return {
    issue,
    available,
    refs: document?.refs ?? null,
    quarter,
    evidence,
    seen,
    research,
    counter,
    earliest,
    signed,
    check,
    prior: publish ? editions[0].quarter : null,
    originalSigned: time >= 105,
    experiments: Number(time >= 100) + Number(time >= 128),
    teamCalls,
    teamBilled,
    labCalls,
    labBilled,
  }
}
