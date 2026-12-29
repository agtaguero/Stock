// Linux, Node 24. Fresh profile, packaged Electron, production one-second scheduler.
// Each cycle overlaps a real playback subscription with one offline research plan.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect } from '@playwright/test'
import { at, demo, launch, moment } from '../e2e/fixture.ts'
import { resources, restartChild } from './linux.mjs'

const rounds = Number(process.argv[2] ?? 6)
assert.ok(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 420)
const scenarios = ['limited', 'normal', 'unknown', 'partial', 'startup', 'mismatch']
const out = resolve('tmp')
await mkdir(out, { recursive: true })
const dir = await mkdtemp(join(out, 'research-cycles-'))
const session = await launch(dir)
const { app, page, close } = session
const began = performance.now()
const elapsed = () => Math.round(performance.now() - began)
const emit = data => console.log(JSON.stringify({ ms: elapsed(), ...data }))
const status = () => page.evaluate(() => window.guanchao.status())
const inspect = (query = {}) => page.evaluate(query => window.guanchao.research(query), query)
const send = command => page.evaluate(command => window.guanchao.researchCommand(command), command)
const first = await status()
const requests = new Set()
const settledByMonth = new Map()
const snapshots = new Map()
const startAt = '14:32:08'
let restarts = 0,
  reports = 0,
  released = 0,
  ticks = 0,
  reconciled = 0,
  paidFen = 0,
  settled = 0

async function issue(s, action, options) {
  const command = {
    action,
    revision: s.plan.revision,
    database: s.database,
    location: 'local',
    operation: randomUUID(),
    ...(options ? { options } : {}),
  }
  const result = await send(command)
  assert.ok(result.receipt, 'expected a confirmed control receipt')
  const replay = await send(command)
  assert.deepEqual(replay.receipt, result.receipt)
  assert.equal(replay.plan.id, result.plan.id)
  return { command, receipt: result.receipt }
}

async function waitFor(predicate, timeout = 24000) {
  let last
  await expect
    .poll(
      async () => {
        last = await inspect()
        assert.equal(last.database, first.database)
        assert.equal(last.requests + last.expenseFen, 0)
        return predicate(last)
      },
      { timeout, intervals: [200, 350, 500] },
    )
    .toBe(true)
  return last
}

async function restartWhileWaiting() {
  const before = await status()
  restartChild(session)
  await expect
    .poll(
      async () => {
        try {
          const fresh = await status()
          return (
            fresh.instance !== before.instance &&
            fresh.database === before.database &&
            fresh.subscriptions === 1
          )
        } catch {
          return false
        }
      },
      { timeout: 26000, intervals: [500, 900] },
    )
    .toBe(true)
  restarts++
}

function checkEnd(s, plan, scenario, paid) {
  const jobs = s.plan.jobs
  const expected = scenario === 'mismatch' || scenario === 'partial' ? 1 : 2
  const count = expected === 2 ? 2 : 0
  const release = ['limited', 'startup'].includes(scenario) ? 1 : 0
  assert.equal(s.plan.id, plan)
  assert.equal(s.plan.phase, count ? 'completed' : 'stopped')
  assert.equal(jobs.length, expected)
  assert.equal(jobs.filter(j => j.report).length, count)
  if (count) {
    assert.equal(jobs[0].topic, jobs[1].topic)
    assert.equal(jobs[1].report.replaces, jobs[0].eventId)
    assert.deepEqual(
      jobs.map(j => j.report.valueFen),
      [22150000000, 18500000000],
    )
    assert.equal(s.history.filter(e => e.text.includes('未重复立题')).length, 2)
  }
  assert.equal(s.charges.length, expected + release)
  assert.equal(s.charges.filter(c => c.stage === 'released').length, release)
  assert.equal(s.charges.filter(c => c.stage === 'settled').length, expected)
  for (const charge of s.charges) {
    assert.equal(charge.plan, plan)
    assert.ok(!requests.has(charge.request))
    requests.add(charge.request)
    if (charge.stage === 'settled') {
      assert.equal(charge.actualFen, paid ? 120 : 0)
      settledByMonth.set(charge.month, (settledByMonth.get(charge.month) ?? 0) + charge.actualFen)
      paidFen += charge.actualFen
      settled++
    }
  }
  reports += count
  released += release
  const b = s.balance
  assert.equal(b.reservedFen + b.sentFen + b.unknownFen + b.unresolved + b.excessFen, 0)
  assert.equal(b.settledFen, settledByMonth.get(b.month) ?? 0)
  assert.equal(b.remainingFen, paid ? 15000 - b.settledFen : 0)
  assert.equal(b.frozen, false)
  assert.equal(s.previous.length, Math.min(plan - 1, 20))
  snapshots.set(plan, { plan: s.plan, charges: s.charges })
}

try {
  await demo(page)
  emit({ phase: 'start', rounds, ...resources(app) })
  for (let plan = 1; plan <= rounds; plan++) {
    const start = elapsed()
    const scenario = scenarios[(plan - 1) % scenarios.length]
    // 420 rounds at most, 60 paid rehearsals. Never hit the synthetic monthly limit.
    const paid = (plan - 1) % 7 === 0
    const restart = (plan - 1) % 24 === 0
    assert.ok(!restart || scenario === 'limited')
    const started = await issue(await inspect(), 'start', {
      scenario,
      recipient: 'fixture',
      minutes: 5,
      budgetFen: paid ? 15000 : 0,
      permissions: {
        research: true,
        background: restart,
        pay: paid,
        send: false,
        search: false,
        writeTools: false,
        trade: false,
      },
    })
    assert.equal(started.receipt.plan, plan)
    await page.getByTestId('watch-DEMO04').click()
    await at(page, 'DEMO04', startAt)
    await page.getByTestId('watch-DEMO01').click()
    await at(page, 'DEMO01', startAt)
    await page.getByRole('button', { name: '播放演示', exact: true }).click()
    await expect.poll(async () => (await status()).subscriptions).toBe(1)
    if (restart) {
      await waitFor(s => s.plan.jobs[0]?.stage === 'waiting')
      await restartWhileWaiting()
      const replay = await send(started.command)
      assert.deepEqual(replay.receipt, started.receipt)
      assert.equal(replay.plan.id, plan)
    }
    if (scenario === 'partial' || scenario === 'unknown') {
      const unknown = await waitFor(s => s.balance.unresolved === 1)
      assert.equal(unknown.plan.jobs[0].report, null)
      if (scenario === 'partial') await issue(unknown, 'stop')
      await issue(await inspect(), 'reconcile')
      reconciled++
    }
    const end = await waitFor(s => ['completed', 'stopped'].includes(s.plan.phase))
    checkEnd(end, plan, scenario, paid)
    assert.equal(
      (await inspect({ operation: started.command.operation })).receipt.confirmed,
      started.receipt.confirmed,
    )
    await page.getByRole('button', { name: '暂停演示', exact: true }).click()
    await expect.poll(async () => (await status()).subscriptions).toBe(0)
    const clock = await page.locator('.desktop').getAttribute('data-at')
    assert.match(clock, /^14:32:\d{2}$/)
    const moved = Number(clock.slice(-2)) - 8
    assert.ok(moved > 0)
    ticks += moved
    await moment(page, '10:32:59')
    await at(page, 'DEMO01', '10:32:59')
    await expect(page.getByTestId('why-panel')).toContainText('5,598')
    await page.getByRole('button', { name: '回到现在', exact: true }).click()
    await at(page, 'DEMO01', clock)
    await moment(page, '盘中 14:32:08')
    await at(page, 'DEMO01', startAt)
    const probe = await status()
    assert.equal(probe.database, first.database)
    assert.ok(!probe.ai && !probe.trading && !probe.busy && !probe.subscriptions)
    assert.equal(app.windows().length, 1)
    emit({
      phase: 'idle',
      plan,
      scenario,
      paid,
      restarts,
      reports,
      released,
      settled,
      paidFen,
      ticks,
      cycleMs: elapsed() - start,
      ...resources(app),
    })
  }
  // Read all plans again, including those outside the most recent page.
  const verifyStart = elapsed()
  for (const [plan, expected] of snapshots) {
    const actual = await inspect({ plan })
    assert.equal(actual.database, first.database)
    assert.deepEqual({ plan: actual.plan, charges: actual.charges }, expected)
  }
  emit({
    phase: 'verified',
    rounds,
    archiveMs: elapsed() - verifyStart,
    requests: requests.size,
    restarts,
    reports,
    released,
    settled,
    paidFen,
    ticks,
    reconciled,
    ...resources(app),
  })
} finally {
  try {
    await close()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
emit({ phase: 'closed', rounds })
