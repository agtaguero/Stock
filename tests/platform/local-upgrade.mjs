// Use real binaries and disposable profiles. CI also stages an in-place deb upgrade.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { lstat, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { launch } from '../e2e/fixture.ts'
import { schema, upgrading } from './preview-version.mjs'

assert.equal(process.argv.length, 4, 'Provide previous and current desktop binaries')
const stage = ['--seed', '--verify', '--rollback'].includes(process.argv[2]) ? process.argv[2] : null
const installed = '/opt/guanchao-stock-p1/guanchao-stock-p1'
const [previous, current] = stage
  ? [installed, installed]
  : process.argv.slice(2).map(name => resolve(name))
const server = binary => join(dirname(binary), 'resources', 'backend', 'stock-server')
const samples = new URL('../../docs/evidence/p14/examples/', import.meta.url)
const contents = await Promise.all(
  ['01-fictional-raw.csv', '02-fictional-tushare.csv', '04-fictional-update.csv'].map(name =>
    readFile(new URL(name, samples), 'utf8'),
  ),
)
const root = stage ? resolve(process.argv[3]) : await mkdtemp(join(tmpdir(), 'gc-history-'))
if (stage) {
  assert.equal(process.env.CI, 'true')
  assert.equal(await realpath(root), root)
  assert.match(root, /^\/tmp\/gc-deb-[a-zA-Z0-9]+\/fixture$/)
  const info = await lstat(root)
  assert.ok(info.isDirectory() && info.uid === process.getuid() && (info.mode & 0o077) === 0)
  if (stage === '--seed') assert.deepEqual(await readdir(root), [])
}
const env = { HOME: root, PATH: process.env.PATH, LANG: 'C.UTF-8' }
const cli = (binary, ...args) =>
  execFileSync(server(binary), args, { env, timeout: 30000, encoding: 'utf8' }).trim()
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

async function subscribe(page) {
  const saved = await page.evaluate(async () => {
    const api = window.guanchao
    let current = await api.pilot()
    if (current.revision !== 0) throw new Error('Expected a fresh pilot journal')
    for (const extra of [
      { action: 'subscribe', team: 'B', channel: 'phone' },
      { action: 'subscribe', team: 'B', channel: 'email' },
      { action: 'play' },
    ]) {
      const { database, scope, revision } = current
      current = await api.pilotCommand({
        database,
        scope,
        revision,
        operation: crypto.randomUUID(),
        ...extra,
      })
    }
    return api.pilotAt(current.revision)
  })
  assert.deepEqual(saved.follow.actions, [])
  assert.ok(saved.follow.subscriptions.every(s => !s.actions.length))
  assert.equal(saved.revision, 3)
  assert.equal(saved.follow.subscriptions.filter(s => s.subscribed).length, 2)
  assert.equal(saved.follow.externalSends, 0)
  assert.equal(saved.research.study.netBp, 420)
  assert.equal(saved.research.study.benchmarkBp, 500)
  return saved
}

async function checkPilot(page, experiment, restored) {
  const now = await page.evaluate(() => window.guanchao.pilot())
  assert.equal(now.database, experiment.database)
  assert.equal(now.revision, experiment.revision + Number(restored))
  assert.equal(now.follow.externalSends, 0)
  if (restored) {
    assert.notEqual(now.scope, experiment.scope)
    assert.ok(now.follow.restored)
    assert.ok(now.follow.subscriptions.every(s => !s.subscribed && !s.retained))
    assert.ok(!now.mailboxes?.some(box => box.preview))
  } else {
    assert.equal(now.scope, experiment.scope)
    assert.equal(now.follow.subscriptions.filter(s => s.subscribed).length, 2)
    if (now.mailboxes) assert.equal(now.mailboxes.filter(box => box.preview).length, 2)
  }
  const saved = await page.evaluate(rev => window.guanchao.pilotAt(rev), experiment.revision)
  assert.deepEqual(saved.follow, experiment.follow)
  assert.deepEqual(saved.research, experiment.research)
  assert.deepEqual(saved.mailboxes ?? [], [])
}

async function seed() {
  const oldVersion = cli(previous, '--version')
  const db = schema(oldVersion)
  const initial = await session(previous, 'library', async page => {
    await add(page, contents[0], 1)
    await add(page, contents[1], 2)
    const original = await history(page, 2)
    const experiment = db === 5 ? await subscribe(page) : null
    return { oldVersion, original, experiment }
  })
  maintain(previous, 'library', '--backup-to', 'before')
  return initial
}

async function verify({ oldVersion, original, experiment }) {
  const newVersion = cli(current, '--version')
  upgrading(oldVersion, newVersion)
  const upgraded = await session(current, 'library', async page => {
    assert.deepEqual(await history(page, 2), original)
    if (schema(newVersion) === 5) {
      const folder = join(root, 'library', 'new', 'local', 'backups')
      const copies = (
        await readdir(folder).catch(e => {
          if (e.code === 'ENOENT') return []
          throw e
        })
      ).filter(name => name.includes('-before-upgrade-'))
      if (schema(oldVersion) === 4) {
        assert.equal(copies.length, 1)
        const meta = JSON.parse(await readFile(join(folder, copies[0], 'guanchao-backup.json'), 'utf8'))
        assert.equal(meta.schema, 4)
        experiment = await subscribe(page)
      } else {
        assert.equal(copies.length, 0)
        assert.ok(experiment)
      }
      await checkPilot(page, experiment, false)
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
      if (experiment) await checkPilot(page, experiment, true)
      return history(page, 3)
    }),
    upgraded,
  )
  console.log(
    JSON.stringify({
      oldVersion,
      newVersion,
      schema: schema(newVersion),
      preserved: 2,
      restored: 3,
      pilotRevisions: experiment?.revision ?? 0,
      restoredSubscriptions: experiment ? 0 : null,
    }),
  )
}

async function rollback({ oldVersion, original, experiment }) {
  // Never point an old program at the changed database.
  assert.equal(cli(previous, '--version'), oldVersion)
  maintain(previous, 'rollback', '--restore-from', 'before')
  assert.deepEqual(
    await session(previous, 'rollback', async page => {
      if (experiment) await checkPilot(page, experiment, true)
      return history(page, 2)
    }),
    original,
  )
  console.log(JSON.stringify({ oldVersion, rolledBack: 2, restoredOriginalPilot: !!experiment }))
}

if (stage) {
  const path = join(root, 'initial.json')
  if (stage === '--seed') {
    await writeFile(path, JSON.stringify(await seed()), { flag: 'wx', mode: 0o600 })
  } else {
    const initial = JSON.parse(await readFile(path, 'utf8'))
    if (stage === '--verify') await verify(initial)
    else await rollback(initial)
  }
} else {
  try {
    upgrading(cli(previous, '--version'), cli(current, '--version'))
    const initial = await seed()
    await verify(initial)
    await rollback(initial)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
