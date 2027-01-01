import { describe, expect, it } from 'vitest'
import { progress, stages, recovery, normal } from './reconcileReports'

describe('双凭证跨进程对照', () => {
  for (const p of ['openai', 'deepseek', 'qwen'] as const) {
    it(p + ' 正常结束的四种顺序', () => {
      const paths = normal(p)
      expect(paths.map(x => [x.first, x.second])).toEqual([
        [2, 2],
        [2, 0],
        [0, 2],
        [0, 0],
      ])
      for (const trial of paths)
        expect(trial.end).toMatchObject({
          tokens: 470,
          short: 3,
          weekly: 3,
          tools: 1,
          conclusions: 1,
          usable: true,
          slots: 0,
          held: 0,
        })
    })
    for (const [stage] of stages)
      for (const [point] of progress)
        it([p, stage, point].join(' · '), () => {
          const r = recovery(p, stage, point)
          const resume = point === 'both' || point === 'done'
          const stream = resume || point === 'stream',
            meter = resume || point === 'meter'
          expect(r.compete).toEqual([1, 1])
          expect(r.complete).toBe(resume)
          expect(r.finished).toBe(stage === 'verdict' && point === 'done')
          expect(r.proof.map(o => o.early)).toEqual([stream, meter])
          expect(r.data.committedAfter).toBe(point === 'both')
          expect(r.rows).toHaveLength(7)
          expect(r.rows[0].early).toBe(
            stage === 'tool' ? (stream ? '200' : '待核') : stream ? '470' : '200 + 待核',
          )
          expect(r.rows[0].late).toBe(!resume && stage === 'tool' ? '200' : '470')
          expect(r.rows[2].early).toBe('0 格')
          expect(r.rows[2].late).toBe(stage === 'tool' && resume ? '2 格' : '0 格')
          expect(r.rows[3].early).toBe(meter ? '0 格' : '2 格')
          expect(r.rows[4].early).toBe(meter ? '0 席' : '1 席')
          expect(r.rows[5].late).toBe(resume || stage === 'verdict' ? '1 次' : '0 次')
          expect(r.rows[6].late).toBe(resume ? '1 次' : '0 次')
          expect(r.title === '只补账，不续做').toBe(!resume)
        })
  }
})
