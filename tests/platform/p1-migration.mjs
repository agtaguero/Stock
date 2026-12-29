// Fresh temp roots only. No prior installation, user profile or service key.
import { strict as assert } from 'node:assert'
import { spawn, execFileSync, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'

const bins = process.argv.slice(2).map(v => resolve(v))
assert.equal(bins.length, 2, 'Provide the unpacked P0 and P1 stock-server executables')
const [p0, p1] = bins
const temp = await mkdtemp(join(tmpdir(), 'gc-p1-migration-'))
const path = name => join(temp, name)
const env = { HOME: temp, PATH: process.env.PATH, LANG: 'C.UTF-8', PYTHONTZPATH: '' }
const prefs = '/preferences/personal'
const research = '/research'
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
async function withService(bin, folder, test) {
  const token = randomBytes(36).toString('base64url')
  const auth = path(randomUUID())
  await writeFile(auth, token, { mode: 0o600 })
  const proc = spawn(bin, ['--data-dir', path(folder), '--token-file', auth, '--port', '0'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  proc.stderr.resume()
  const lines = createInterface({ input: proc.stdout })
  try {
    const signal = AbortSignal.timeout(25000)
    const [line] = await Promise.race([
      once(lines, 'line', { signal }),
      once(proc, 'exit', { signal }).then(() => {
        throw new Error('Isolated stock-server stopped before startup')
      }),
    ])
    const { port, instance } = JSON.parse(line)
    assert.ok(Number.isSafeInteger(port) && port > 0)
    const controller = randomUUID()
    const url = 'http://127.0.0.1:' + port + '/v1'
    assert.equal((await fetch(url + '/health', { signal: AbortSignal.timeout(6000) })).status, 401)
    async function api(route, body, method = 'GET', headers = {}) {
      const response = await fetch(url + route, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: 'Bearer ' + token,
          'X-Stock-Window': controller,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      assert.equal(response.status, 200, route + ' returned ' + response.status)
      assert.equal(response.headers.get('X-Stock-Instance'), instance)
      return response.json()
    }
    const health = await api('/health')
    assert.equal(health.instance, instance)
    assert.ok(!health.ai && !health.trading)
    await test(api, health)
  } finally {
    lines.close()
    if (proc.exitCode === null && proc.signalCode === null) {
      const exit = once(proc, 'exit')
      proc.kill('SIGTERM')
      const force = setTimeout(() => proc.kill('SIGKILL'), 12000)
      try {
        await exit
      } finally {
        clearTimeout(force)
      }
    }
  }
}
const command = (api, state, action, options) =>
  api(
    research + '/commands',
    {
      action,
      database: state.database,
      location: 'server',
      operation: randomUUID(),
      revision: state.plan.revision,
      ...(options ? { options } : {}),
    },
    'POST',
    { 'X-Stock-Database': state.database },
  )

try {
  const legacy = version(p0)
  const pilot = version(p1)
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
    assert.equal(maintenance(p1, 'pilot', '--backup-to', path('v3')).schema, 3)
    assert.equal(maintenance(p1, 'isolated', '--restore-from', path('v3')).schema, 3)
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
  checkDb('pilot', 3)
  checkDb('isolated', 3)
  const newer = spawnSync(p0, ['--data-dir', path('wrong'), '--restore-from', path('v3')], limits)
  assert.equal(newer.status, 1)
  assert.match(newer.stderr, /版本/)
  assert.ok(!existsSync(path('wrong')))
  // Roll back with the actual pre-upgrade backup, never with the live v3 files.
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
  console.log(
    JSON.stringify({
      legacy,
      pilot,
      groups: personal.groups.length,
      alerts: personal.alerts.length,
      original: 2,
      upgraded: 3,
      backupRevoked: true,
      lateSettlementFen: 120,
      rollback: 2,
      rejectedNewer: true,
    }),
  )
} finally {
  await rm(temp, { recursive: true, force: true })
}
