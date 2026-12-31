// Use the actual P1.4 through P1.9 Linux binaries with disposable profiles only.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { launch } from '../e2e/fixture.ts'

assert.equal(process.argv.length, 4, 'Provide previous and current desktop binaries')
const [previous, current] = process.argv.slice(2).map(name => resolve(name))
const server = binary => join(dirname(binary), 'resources', 'backend', 'stock-server')
const samples = new URL('../../docs/evidence/p14/examples/', import.meta.url)
const contents = await Promise.all(
  ['01-fictional-raw.csv', '02-fictional-tushare.csv', '04-fictional-update.csv'].map(name =>
    readFile(new URL(name, samples), 'utf8'),
  ),
)
const root = await mkdtemp(join(tmpdir(), 'gc-history-'))
const env = { HOME: root, PATH: process.env.PATH, LANG: 'C.UTF-8' }
const cli = (binary, ...args) =>
  execFileSync(server(binary), args, { env, timeout: 30000, encoding: 'utf8' }).trim()
const schema = version => (version.endsWith('.p1.9') ? 5 : 4)
const maintain = (binary, name, action, copy) => {
  const receipt = JSON.parse(
    cli(binary, '--data-dir', join(root, name, 'new', 'local'), action, join(root, copy)),
  )
  assert.equal(receipt.schema, schema(cli(binary, '--version')))
}
async function session(binary, name, read) {
  process.env.GUANCHAO_APP = binary
  const { page, close } = await launch(join(root, name))
  try {
    const status = await page.evaluate(() => window.guanchao.status())
    assert.equal(status.location, 'local')
    assert.equal(status.ai || status.trading, false)
    return await read(page)
  } finally {
    await close()
  }
}
async function add(page, text, id) {
  const saved = await page.evaluate(async csv => {
    const api = window.guanchao
    const { ticket, summary } = await api.dailyPreview(new TextEncoder().encode(csv))
    if (!ticket) throw new Error('Expected a new edition')
    return api.dailyCommit({ ticket, fileSha: summary.fileSha })
  }, text)
  assert.equal(saved.id, id)
}
async function history(page, size) {
  const rows = await page.evaluate(async () => {
    const daily = window.guanchao
    const editions = await daily.dailyEditions()
    return Promise.all(
      editions.map(async e => {
        const view = await daily.dailySeries({ version: e.id, query: '', symbol: '000001.SZ' })
        return { e, view }
      }),
    )
  })
  assert.equal(rows.length, size)
  for (const [i, { e, view }] of rows.entries()) {
    assert.equal(e.id, size - i)
    assert.deepEqual(view.edition, e)
    const d = view.points.find(x => x.date === '2025-12-30')
    assert.equal(d.closeFen, 1199 + e.id)
    assert.equal(d.revision, e.id)
    // Edition 2 is a separate Tushare observation. Only the second raw
    // file supersedes edition 1. It must not inherit the Tushare quote.
    assert.equal(e.summary.source, e.id === 2 ? 'tushare' : 'csv')
    assert.equal(view.points.length, e.id === 2 ? 3 : 4)
    if (e.id === 3) assert.equal(d.previous.closeFen, 1200)
    else assert.equal(d.previous, null)
  }
  return rows
}

try {
  const oldVersion = cli(previous, '--version')
  const newVersion = cli(current, '--version')
  const versions = ['4', '5', '6', '7', '7.1', '8', '9'].map(suffix => '1.0.0-alpha.1.p1.' + suffix)
  const start = versions.indexOf(oldVersion)
  assert.ok(
    start >= 0 && start < versions.indexOf(newVersion),
    'Expected an upgrade across tested releases',
  )
  const original = await session(previous, 'library', async page => {
    await add(page, contents[0], 1)
    await add(page, contents[1], 2)
    return history(page, 2)
  })
  maintain(previous, 'library', '--backup-to', 'before')
  let experiment
  const upgraded = await session(current, 'library', async page => {
    assert.deepEqual(await history(page, 2), original)
    if (schema(newVersion) === 5) {
      const folder = join(root, 'library', 'new', 'local', 'backups')
      const copies = (await readdir(folder)).filter(name => name.includes('-before-upgrade-'))
      assert.equal(copies.length, 1)
      const originalMeta = JSON.parse(
        await readFile(join(folder, copies[0], 'guanchao-backup.json'), 'utf8'),
      )
      assert.equal(originalMeta.schema, 4)
      experiment = await page.evaluate(async () => {
        const api = window.guanchao
        let current = await api.pilot()
        if (current.revision !== 0) throw new Error('Expected a fresh pilot journal')
        for (const channel of ['phone', 'email']) {
          const { database, scope, revision } = current
          current = await api.pilotCommand({
            database,
            scope,
            revision,
            operation: crypto.randomUUID(),
            action: 'subscribe',
            team: 'B',
            channel,
          })
        }
        return api.pilotAt(current.revision)
      })
      assert.deepEqual(experiment.follow.actions, [])
      assert.ok(experiment.follow.subscriptions.every(s => !s.actions.length))
      assert.equal(experiment.revision, 2)
      assert.equal(experiment.follow.subscriptions.filter(s => s.subscribed).length, 2)
      assert.equal(experiment.follow.externalSends, 0)
    }
    await add(page, contents[2], 3)
    const result = await history(page, 3)
    assert.deepEqual(result.slice(1), original)
    return result
  })
  maintain(current, 'library', '--backup-to', 'after')
  maintain(current, 'copy', '--restore-from', 'after')
  assert.deepEqual(
    await session(current, 'copy', async page => {
      if (experiment) {
        const restored = await page.evaluate(() => window.guanchao.pilot())
        assert.equal(restored.revision, experiment.revision + 1)
        assert.equal(restored.database, experiment.database)
        assert.notEqual(restored.scope, experiment.scope)
        assert.ok(restored.follow.restored)
        assert.ok(restored.follow.subscriptions.every(s => !s.subscribed && !s.retained))
        const saved = await page.evaluate(rev => window.guanchao.pilotAt(rev), experiment.revision)
        assert.deepEqual(saved.follow, experiment.follow)
      }
      return history(page, 3)
    }),
    upgraded,
  )
  // Go back only through the pre-upgrade backup. Never point the old app at the changed database.
  maintain(previous, 'rollback', '--restore-from', 'before')
  assert.deepEqual(await session(previous, 'rollback', page => history(page, 2)), original)
  console.log(
    JSON.stringify({
      oldVersion,
      newVersion,
      schema: schema(newVersion),
      preserved: 2,
      restored: 3,
      rolledBack: 2,
    }),
  )
} finally {
  await rm(root, { recursive: true, force: true })
}
