// Separate cold instances on separate virtual displays. No control of pre-existing processes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { launch, demo, at } from '../e2e/fixture.ts'
import { instancePids } from './linux.mjs'
import { readMemory } from './process-tail.mjs'

const env = process.env
assert.ok(process.platform === 'linux' && env.GUANCHAO_TEST_CONTAINER === '1' && env.GUANCHAO_APP)
assert.ok(env.TEST_FIRST_DISPLAY && env.TEST_FIRST_AUTH && env.DISPLAY && env.XAUTHORITY)
assert.notEqual(env.DISPLAY, env.TEST_FIRST_DISPLAY)
const tmp = resolve('tmp')
await mkdir(tmp, { recursive: true })
const root = await mkdtemp(join(tmp, 'shared-pages-'))
const now = () => Math.round(performance.now())
const log = row => console.log(JSON.stringify(row))

function snapshot(active) {
  const group = instancePids(active.app)
  assert.equal(group.size, 7)
  const ids = []
  const total = { pss: 0, anon: 0, file: 0, shmem: 0, rss: 0, private: 0, shared: 0 }
  for (const id of group) {
    const handle = '/proc/' + id + '/'
    const stat = readFileSync(handle + 'stat', 'utf8')
    ids.push(id + '-' + stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/)[19])
    const memory = readFileSync(handle + 'smaps_rollup', 'utf8')
    const value = key => {
      const m = memory.match(new RegExp('^' + key + ':\\s+(\\d+) kB$', 'm'))
      assert.ok(m)
      return Number(m[1])
    }
    const [pss, anon, file, shmem] = readMemory(memory)
    total.pss += pss
    total.anon += anon
    total.file += file
    total.shmem += shmem
    total.rss += value('Rss')
    total.private += value('Private_Clean') + value('Private_Dirty')
    total.shared += value('Shared_Clean') + value('Shared_Dirty')
  }
  assert.equal(total.rss, total.private + total.shared)
  assert.ok(Math.abs(total.pss - total.anon - total.file - total.shmem) <= 21)
  return { keys: ids.sort(), total }
}

async function check(session) {
  await at(session.page, 'DEMO01', '14:32:08')
  assert.equal(session.app.windows().length, 1)
  const s = await session.page.evaluate(() => window.guanchao.status())
  assert.equal(s.location, 'local')
  assert.equal(s.ai || s.trading || s.busy, false)
  assert.equal(s.subscriptions, 0)
  return s
}

async function run() {
  const { DISPLAY, XAUTHORITY } = env
  env.DISPLAY = env.TEST_FIRST_DISPLAY
  env.XAUTHORITY = env.TEST_FIRST_AUTH
  const main = await launch(join(root, 'primary'))
  env.DISPLAY = DISPLAY
  env.XAUTHORITY = XAUTHORITY
  try {
    await demo(main.page)
    const initial = await check(main)
    const first = snapshot(main)
    const start = now()
    const observed = new Set([initial.instance])
    for (let phase = 0; phase <= 6; phase++) {
      const other = phase % 2 === 1 ? await launch(join(root, 'second-' + phase)) : null
      try {
        if (other) {
          await demo(other.page)
          const s = await check(other)
          assert.notEqual(s.database, initial.database)
          assert.ok(!observed.has(s.instance))
          observed.add(s.instance)
          assert.equal(instancePids(other.app).size, 7)
        }
        const ready = now()
        for (const second of [5, 10]) {
          await delay(Math.max(0, ready + second * 1000 - now()))
          const position = now()
          const reading = snapshot(main)
          assert.deepEqual(reading.keys, first.keys)
          log({
            phase,
            other: Boolean(other),
            second,
            ready_ms: ready - start,
            actual_ms: position - start,
            ...reading.total,
          })
        }
        const s = await check(main)
        assert.equal(s.instance, initial.instance)
        assert.equal(s.database, initial.database)
        if (other) await check(other)
      } finally {
        if (other) await other.close()
      }
    }
    assert.equal(observed.size, 4)
  } finally {
    await main.close()
  }
}

try {
  await run()
  log({ closed: true, instances: 4, processes: 7 })
} finally {
  await rm(root, { recursive: true, force: true })
}
