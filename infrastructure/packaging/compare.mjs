// Build a standalone comparison for offline review. Only the 13 pairs of
// committed test views are accepted, never a directory of arbitrary images.
import assert from 'node:assert/strict'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const keys = [
  'account',
  'candles',
  'comparison',
  'early-team',
  'empty',
  'empty-team',
  'experiments',
  'market',
  'narrow',
  'replay',
  'search',
  'teams',
  'why',
]
const base = 'docs/evidence/p14'
const input = async (...parts) => {
  const file = resolve(base, ...parts)
  assert.equal(await realpath(file), file, 'Refuse a symlink in a trial kit source')
  return file
}
const html = await readFile(await input('compare.html'), 'utf8')
const src = {}
for (const key of keys) {
  for (const v of ['p0', 'p14']) {
    const name = v + '-' + key + '.png'
    const bytes = await readFile(await input('views', name))
    assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a')
    assert.deepEqual(
      [bytes.readUInt32BE(16), bytes.readUInt32BE(20)],
      key === 'narrow' ? [426, 750] : [1440, 900],
    )
    src[name] = 'data:image/png;base64,' + bytes.toString('base64')
  }
}
const slot = /const pool\s*=\s*\{\}\s*;?\s*\/\/ EMBEDDED_VIEWS/
assert.ok(slot.test(html))
const result = html.replace(slot, () => 'const pool=' + JSON.stringify(src) + ';')
const destination = process.argv[2]
assert.ok(destination?.endsWith('.html'), 'Pass an unused .html output filename.')
await writeFile(destination, result, { flag: 'wx' })
console.log(keys.length + ' pairs packaged.')
