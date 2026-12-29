// Exercise the normal one-second scheduler in the same isolated app as the three windows.
// Only this driver starts plans. We never access the user's profile or external providers.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'

export function researchProbe(page, database) {
  let plans = 0
  const requests = new Set()
  const read = async () => {
    const s = await page.evaluate(() => window.guanchao.research())
    assert.equal(s.database, database)
    assert.equal(s.location, 'local')
    assert.equal(s.requests + s.expenseFen + s.balance.settledFen + s.balance.unresolved, 0)
    assert.equal(s.plan.id, plans || 1)
    if (plans === 0) assert.equal(s.plan.phase, 'draft')
    else assert.ok(['running', 'completed'].includes(s.plan.phase))
    return s
  }

  function verify(s) {
    assert.equal(s.plan.phase, 'completed')
    assert.equal(s.plan.delivered, 4)
    const [original, review] = s.plan.jobs
    assert.equal(original.topic, review.topic)
    assert.equal(review.report.replaces, original.eventId)
    assert.deepEqual(
      s.plan.jobs.map(job => job.report.valueFen),
      [22150000000, 18500000000],
    )
    assert.equal(s.charges.length, 2)
    for (const c of s.charges) {
      assert.equal(c.plan, plans)
      assert.equal(c.stage, 'settled')
      assert.equal(c.actualFen, 0)
      assert.ok(!requests.has(c.request))
      requests.add(c.request)
    }
  }

  return {
    async before() {
      const s = await read()
      if (s.plan.phase === 'running') return s.plan.id
      if (plans) verify(s)
      const cmd = {
        database,
        location: 'local',
        operation: randomUUID(),
        action: 'start',
        revision: s.plan.revision,
        options: {
          recipient: 'fixture',
          minutes: 5,
          scenario: 'normal',
          budgetFen: 0,
          permissions: {
            research: true,
            send: false,
            pay: false,
            background: false,
            trade: false,
            writeTools: false,
            search: false,
          },
        },
      }
      const next = await page.evaluate(command => window.guanchao.researchCommand(command), cmd)
      plans++
      assert.equal(next.database, database)
      assert.equal(next.receipt.operation, cmd.operation)
      assert.equal(next.plan.id, plans)
      assert.equal(next.plan.phase, 'running')
      return plans
    },
    async after() {
      const s = await read()
      return s.plan.phase === 'running' ? s.plan.id : null
    },
    async finish() {
      await expect.poll(async () => (await read()).plan.phase, { timeout: 30000 }).toBe('completed')
      verify(await read())
      assert.equal(requests.size, 2 * plans)
      return { plans, reports: 2 * plans, settled: requests.size, expenseFen: 0 }
    },
  }
}
