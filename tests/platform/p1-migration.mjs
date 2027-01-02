// Fresh temp roots only. No prior installation, user profile or service key.
import { strict as assert } from 'node:assert'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'
import { command, research, withIsolatedService } from './isolated-service.mjs'
import { schema } from './preview-version.mjs'

const bins = process.argv.slice(2).map(v => resolve(v))
assert.ok(
  [2, 3].includes(bins.length),
  'Provide P0, P1.4–P1.9.11 and optionally a schema-3 P1 stock-server',
)
const [p0, p1, priorP1] = bins
const temp = await mkdtemp(join(tmpdir(), 'gc-p1-migration-'))
const path = name => join(temp, name)
const env = { HOME: temp, PATH: process.env.PATH, LANG: 'C.UTF-8', PYTHONTZPATH: '' }
const prefs = '/preferences/personal'
const limits = { env, timeout: 30000, encoding: 'utf8' }
const version = bin => execFileSync(bin, ['--version'], limits).trim()
const maintenance = (bin, root, action, snapshot) =>
  JSON.parse(execFileSync(bin, ['--data-dir', path(root), action, snapshot], limits))
function checkDb(name, expected) {
  const db = new DatabaseSync(path(name + '/database/stock.sqlite3'), { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok')
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, expected)
  } finally {
    db.close()
  }
}
const withService = (bin, folder, test) => withIsolatedService(bin, temp, folder, test)

try {
  const legacy = version(p0)
  const pilot = version(p1)
  const currentSchema = schema(pilot)
  assert.notEqual(legacy, pilot)
  let personal, original
  const key = randomUUID()
  await withService(p0, 'original', async (api, health) => {
    original = health.database
    const prior = await api(prefs)
    prior.groups = [
      { name: '重点', symbols: ['DEMO04', 'DEMO05'] },
      { name: '观察', symbols: ['DEMO01'] },
    ]
    prior.alerts = [
      {
        id: 'offline',
        symbol: 'DEMO05',
        metric: 'price',
        direction: 'above',
        value: 22,
        enabled: true,
        once: true,
      },
    ]
    personal = await api(prefs, prior, 'PUT', { 'Idempotency-Key': key })
    assert.equal(personal.revision, 1)
    assert.equal(maintenance(p0, 'original', '--backup-to', path('v2')).schema, 2)
  })
  checkDb('original', 2)
  assert.equal(maintenance(p1, 'pilot', '--restore-from', path('v2')).schema, 2)
  await withService(p1, 'pilot', async (api, health) => {
    assert.equal(health.database, original)
    assert.deepEqual(await api(prefs), personal)
    const copies = (await readdir(path('pilot/backups'))).filter(f => f.includes('-before-upgrade-'))
    assert.equal(copies.length, 1)
    const meta = JSON.parse(
      await readFile(path('pilot/backups/' + copies[0] + '/guanchao-backup.json'), 'utf8'),
    )
    assert.equal(meta.schema, 2)
    const empty = await api(research)
    assert.equal(empty.plan.phase, 'draft')
    assert.ok(!Object.values(empty.plan.options.permissions).some(Boolean))
    await command(api, empty, 'start', {
      recipient: 'fixture',
      scenario: 'unknown',
      minutes: 5,
      budgetFen: 500,
      permissions: { research: true, background: true, pay: true },
    })
    let live = await api(research)
    const deadline = Date.now() + 18000
    while (!live.balance.unresolved && Date.now() < deadline) {
      await wait(200)
      live = await api(research)
    }
    assert.equal(live.balance.unknownFen, 200)
    assert.equal(maintenance(p1, 'pilot', '--backup-to', path('current')).schema, currentSchema)
    assert.equal(maintenance(p1, 'isolated', '--restore-from', path('current')).schema, currentSchema)
    await withService(p1, 'isolated', async (copy, other) => {
      assert.notEqual(other.instance, health.instance)
      assert.deepEqual(await copy(prefs), personal)
      const disabled = await copy(research)
      assert.equal(disabled.plan.phase, 'revoked')
      assert.ok(!Object.values(disabled.plan.options.permissions).some(Boolean))
      assert.equal(disabled.plan.options.budgetFen, 0)
      assert.equal(disabled.balance.unknownFen, 200)
      const checked = await command(copy, disabled, 'reconcile')
      assert.equal(checked.balance.settledFen, 120)
      assert.equal(checked.plan.phase, 'revoked')
      assert.equal(checked.plan.jobs[0].report, null)
    })
    const still = await api(research)
    assert.deepEqual(still.plan, live.plan)
    assert.deepEqual(still.charges, live.charges)
    const stopped = await command(api, still, 'stop')
    const closed = await command(api, stopped, 'reconcile')
    assert.equal(closed.balance.settledFen, 120)
    assert.equal(closed.plan.phase, 'stopped')
    assert.equal(closed.charges.length, 1)
  })
  checkDb('pilot', currentSchema)
  checkDb('isolated', currentSchema)
  const newer = spawnSync(p0, ['--data-dir', path('wrong'), '--restore-from', path('current')], limits)
  assert.equal(newer.status, 1)
  assert.match(newer.stderr, /版本/)
  assert.ok(!existsSync(path('wrong')))
  // Roll back with the actual pre-upgrade backup, never with the live upgraded files.
  const [baseline] = await readdir(path('pilot/backups'))
  assert.equal(
    maintenance(p0, 'rollback', '--restore-from', path('pilot/backups/' + baseline)).schema,
    2,
  )
  for (const location of ['original', 'rollback']) {
    await withService(p0, location, async (api, h) => {
      assert.equal(h.database, original)
      assert.deepEqual(await api(prefs), personal)
    })
    checkDb(location, 2)
  }
  if (priorP1) {
    // In-place upgrade of an actual completed research run. All three
    // services own disposable roots. No real permissions, feeds or charges.
    const previous = version(priorP1)
    let archive
    const folder = 'existing-v3'
    assert.equal(maintenance(priorP1, folder, '--restore-from', path('v2')).schema, 2)
    await withService(priorP1, folder, async api => {
      assert.deepEqual(await api(prefs), personal)
      await command(api, await api(research), 'start', {
        recipient: 'fixture',
        scenario: 'normal',
        minutes: 5,
        budgetFen: 0,
        permissions: { research: true, background: true },
      })
      const deadline = Date.now() + 30000
      archive = await api(research)
      while (archive.plan.phase === 'running' && Date.now() < deadline) {
        await wait(200)
        archive = await api(research)
      }
      assert.equal(archive.plan.phase, 'completed')
      assert.deepEqual(
        archive.plan.jobs.map(j => j.report.valueFen),
        [22150000000, 18500000000],
      )
      assert.equal(archive.balance.settledFen, 0)
    })
    checkDb(folder, 3)
    const checkArchive = async (api, h, restored = false) => {
      assert.equal(h.database, original)
      assert.deepEqual(await api(prefs), personal)
      const after = await api(research)
      assert.deepEqual(after.plan.jobs, archive.plan.jobs)
      assert.deepEqual(after.charges, archive.charges)
      assert.equal(after.plan.phase, restored ? 'revoked' : 'completed')
      if (restored) assert.ok(!Object.values(after.plan.options.permissions).some(Boolean))
      assert.equal(after.balance.settledFen, 0)
      assert.ok(
        Object.entries(after.plan.options.permissions).every(
          ([key, allowed]) => !allowed || archive.plan.options.permissions[key],
        ),
      )
    }
    const earlier = await readdir(path(folder + '/backups'))
    await withService(p1, folder, (api, h) => checkArchive(api, h))
    checkDb(folder, currentSchema)
    const copies = (await readdir(path(folder + '/backups'))).filter(
      f => f.includes('-before-upgrade-') && !earlier.includes(f),
    )
    assert.equal(copies.length, 1)
    const snapshot = path(folder + '/backups/' + copies[0])
    assert.equal(JSON.parse(await readFile(join(snapshot, 'guanchao-backup.json'), 'utf8')).schema, 3)
    await withService(p1, folder, (api, h) => checkArchive(api, h))
    assert.equal((await readdir(path(folder + '/backups'))).length, earlier.length + 1)
    assert.equal(maintenance(priorP1, 'rollback-v3', '--restore-from', snapshot).schema, 3)
    await withService(priorP1, 'rollback-v3', (api, h) => checkArchive(api, h, true))
    checkDb('rollback-v3', 3)
    console.log(
      JSON.stringify({
        previous,
        pilot,
        original: 3,
        upgraded: currentSchema,
        rollback: 3,
        verifiedReports: 2,
        verifiedCharges: archive.charges.length,
        preUpgradeBackups: 1,
      }),
    )
  }
  console.log(
    JSON.stringify({
      legacy,
      pilot,
      groups: personal.groups.length,
      alerts: personal.alerts.length,
      original: 2,
      upgraded: currentSchema,
      backupRevoked: true,
      lateSettlementFen: 120,
      rollback: 2,
      rejectedNewer: true,
    }),
  )
} finally {
  await rm(temp, { recursive: true, force: true })
}
