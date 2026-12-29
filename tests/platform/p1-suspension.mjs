// Linux only. Pause only child processes we spawn below, never a PID from the caller.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { command, research, withIsolatedService } from './isolated-service.mjs'

assert.equal(process.platform, 'linux')
assert.equal(process.argv.length, 3, 'Pass the path to the P1 stock-server executable')
const binary = resolve(process.argv[2])
const temp = await mkdtemp(join(tmpdir(), 'gc-suspend-'))

async function until(api, accept, timeout = 18000) {
  const end = performance.now() + timeout
  while (performance.now() < end) {
    const state = await api(research)
    assert.equal(state.requests + state.expenseFen, 0)
    if (accept(state)) return state
    await wait(90)
  }
  throw new Error('Expected offline transition did not occur')
}

async function freeze(proc, seconds) {
  const state = async () =>
    /^State:\s+T\s/m.test(await readFile('/proc/' + proc.pid + '/status', 'utf8'))
  assert.equal(proc.exitCode, null)
  assert.ok(proc.kill('SIGSTOP'))
  try {
    for (let i = 0; i < 50 && !(await state()); i++) await wait(20)
    assert.ok(await state())
    const began = performance.now()
    await wait(seconds * 1000)
    assert.ok(await state())
    return Math.round(performance.now() - began)
  } finally {
    assert.ok(proc.kill('SIGCONT'))
  }
}

function settled(state) {
  // Only dispatches made this month contribute to this month’s settled balance.
  const entries = state.charges.filter(c => c.stage === 'settled')
  const total = charges => charges.reduce((amount, c) => amount + c.actualFen, 0)
  for (const c of entries) assert.equal(c.actualFen, 120)
  assert.equal(state.balance.settledFen, total(entries.filter(c => c.month === state.balance.month)))
  return total(entries)
}

async function trial(name, background, stage, expires = false) {
  await withIsolatedService(binary, temp, name, async (api, _health, proc) => {
    const draft = await api(research)
    await command(api, draft, 'start', {
      recipient: 'fixture',
      scenario: 'normal',
      minutes: expires ? 1 : 5,
      budgetFen: 500,
      permissions: { research: true, background, pay: true },
    })
    const before = await until(api, s => s.charges[0]?.stage === stage)
    assert.equal(before.charges.length, 1)
    const original = before.charges[0].request
    const duration = await freeze(proc, expires ? 62 : 18)
    const reserved = stage === 'reserved'
    const after = await until(api, s =>
      s.charges.some(c => c.request === original && c.stage === (reserved ? 'released' : 'unknown')),
    )
    assert.equal(after.plan.phase, expires ? 'expired' : background ? 'running' : 'paused')
    assert.equal(after.plan.jobs[0].report, null)
    assert.equal(after.balance.unknownFen, reserved ? 0 : 200)
    assert.equal(settled(after), 0)
    assert.ok(
      after.history.some(row =>
        row.text.includes(expires ? '已到期' : background ? '运行缺口' : '窗口心跳中断'),
      ),
    )
    let current = after
    if (!reserved) {
      // Give the worker several fresh ticks. It cannot adopt a result or send a replacement.
      await wait(2300)
      const pending = await api(research)
      assert.deepEqual(pending.charges, after.charges)
      assert.equal(pending.plan.jobs[0].report, null)
      current = await command(api, pending, 'reconcile')
      assert.equal(current.balance.unknownFen, 0)
      assert.equal(settled(current), 120)
    }
    if (expires) {
      assert.equal(current.plan.phase, 'expired')
      assert.equal(current.charges.length, 1)
      assert.equal(current.plan.jobs[0].report, null)
    } else {
      if (!background) current = await command(api, current, 'resume')
      current = await until(api, s => s.plan.phase === 'completed')
      assert.equal(settled(current), 240)
      assert.equal(current.plan.jobs.filter(j => j.report).length, 2)
      assert.equal(current.charges.filter(c => c.stage === 'settled').length, 2)
      assert.equal(current.charges.length, reserved ? 3 : 2)
    }
    assert.equal(new Set(current.charges.map(c => c.request)).size, current.charges.length)
    assert.equal(current.charges.filter(c => c.request === original).length, 1)
    assert.equal(current.requests + current.expenseFen, 0)
    console.log(
      JSON.stringify({
        name,
        paused_ms: duration,
        stage,
        after: after.plan.phase,
        pending_fen: after.balance.unknownFen,
        finish: current.plan.phase,
        settled_fen: settled(current),
        released: current.charges.filter(c => c.stage === 'released').length,
        reports: current.plan.jobs.filter(j => j.report).length,
      }),
    )
  })
}

try {
  await trial('foreground', false, 'reserved')
  await trial('background', true, 'reserved')
  await trial('dispatched', true, 'sent')
  await trial('expiry', true, 'sent', true)
} finally {
  await rm(temp, { recursive: true, force: true })
}
