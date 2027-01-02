import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { schema, upgrading } from './preview-version.mjs'

const preview = '1.0.0-alpha.1.p1.'

test('patch 10 follows patch 9 and keeps the same backup schema', () => {
  const old = preview + '9.9'
  const next = preview + '9.10'
  assert.equal(schema(old), 5)
  assert.equal(schema(next), 5)
  upgrading(old, next)
  assert.throws(() => upgrading(next, old), /Expected an upgrade/)
  assert.throws(() => upgrading(next, next), /Expected an upgrade/)
  assert.throws(() => upgrading(old, preview + '9.010'), /Unknown preview/)
})

test('patch 11 retains the old database and upgrades directly from the public patch 10', () => {
  const old = preview + '9.10'
  const next = preview + '9.11'
  assert.equal(schema(next), 5)
  upgrading(old, next)
  assert.throws(() => upgrading(next, old), /Expected an upgrade/)
  assert.throws(() => upgrading(next, preview + '9.011'), /Unknown preview/)
})

test('the installed upgrade uses the current desktop version and a reviewed predecessor', () => {
  const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
  const desktop = JSON.parse(read('../../package.json')).version
  const script = read('./installed-upgrade.sh')
  const old = script.match(/^previous=(\S+)$/m)?.[1]
  assert.equal(script.match(/^current=(\S+)$/m)?.[1], desktop)
  upgrading(old, desktop)
})
