import { describe, expect, it } from 'vitest'
import { printTiming, trial, phoneSteps, mailSteps, type Evidence } from './printTiming'

describe('月账逐笔和获证同秒', () => {
  it('两渠道逐秒复算，比较五档等待与并列就绪', () => {
    const values = [
      null,
      null,
      [10, 10],
      [10, 74],
      [10, 75],
      [10, 76],
      [13, 40],
      [15, 40],
      [40, 41],
    ] as const
    let cases = 0
    for (const phone of values)
      for (const mail of values) {
        const rows = [phone, mail].flatMap((v, i) =>
          v ? [{ channel: i ? 'email' : 'phone', delivered: v[0], known: v[1] }] : [],
        )
        for (const wait of [0, 1, 5, 15, 30]) {
          const actual = printTiming(rows, wait, 75)
          const inverse = printTiming([...rows].reverse(), wait, 75)
          let at: number | null = wait ? null : 0
          let sources: string[] = []
          for (let sec = wait * 60; at == null && sec <= wait * 60 + 75; sec++) {
            sources = rows
              .filter(x => x.known <= 75 && x.known <= sec && sec - x.delivered >= wait * 60)
              .map(x => x.channel)
            if (sources.length) at = sec
          }
          expect(actual.start).toBe(at)
          expect(inverse.start).toBe(at)
          expect(actual.sources.map(s => s.channel)).toEqual(sources)
          expect(actual.before).toBe(at != null && at < 75)
          cases++
        }
      }
    expect(cases).toBe(405)
  })
  it('页面的十二种组合与封存时点分开', () => {
    for (const [phone] of phoneSteps)
      for (const [mail] of mailSteps) {
        const expected =
          mail === 'early'
            ? 73
            : phone === '74'
              ? 74
              : phone === '75' || mail === 'same'
                ? 75
                : mail === 'regular'
                  ? 100
                  : null
        expect(trial(phone, mail)).toMatchObject({
          start: expected,
          before: expected != null && expected < 75,
        })
      }
    expect(trial('75', 'same').sources.map(x => x.channel)).toEqual(['phone', 'email'])
  })
  it('排除不属于这笔的回执和格式错误', () => {
    const p: Evidence = { channel: 'phone', delivered: 10, known: 75 }
    for (const rows of [
      [p, p],
      [{ ...p, channel: 'sms' }],
      [{ ...p, delivered: 76 }],
      [{ ...p, known: 75.1 }],
      [{ ...p, known: NaN }],
      [{ ...p, delivered: -1 }],
    ])
      expect(() => printTiming(rows, 1, 75)).toThrow()
    expect(() => printTiming([p], 2, 75)).toThrow()
    expect(() => printTiming([p], 1, NaN)).toThrow()
  })
})
