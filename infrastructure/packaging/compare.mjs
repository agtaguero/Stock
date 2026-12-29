// Build standalone comparisons from named, committed views, never a directory scan.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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
const review = process.argv[3] === '--review'
assert(process.argv.length === (review ? 4 : 3))
if (review) keys.push('filtered', 'picked')
const base = review ? 'docs/evidence/p17' : 'docs/evidence/p14'
const input = async (...parts) => {
  const file = resolve(base, ...parts)
  assert.equal(await realpath(file), file, 'Refuse a symlink in a trial kit source')
  return file
}
const html = await readFile(await input(review ? 'review.html' : 'compare.html'), 'utf8')
const src = {}
for (const key of keys) {
  const sample = key === 'filtered' || key === 'picked'
  for (const v of review ? ['p0', 'p17', 'design'] : ['p0', 'p14']) {
    if (v === 'design' && ['empty', 'empty-team', 'narrow'].includes(key)) continue
    if (v === 'p0' && key === 'picked') continue
    const name = v + '-' + key + '.png'
    const bytes = await readFile(await input('views', name))
    assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a')
    assert.deepEqual(
      [bytes.readUInt32BE(16), bytes.readUInt32BE(20)],
      key === 'narrow' ? [426, 750] : sample ? [900, 860] : [1440, 900],
    )
    src[name] = 'data:image/png;base64,' + bytes.toString('base64')
  }
}
const slot = /const pool\s*=\s*\{\}\s*;?\s*\/\/ EMBEDDED_VIEWS/
assert.equal(Object.keys(src).length, review ? 41 : 26)
assert.equal(html.match(new RegExp(slot, 'g'))?.length, 1)
let result = html.replace(slot, () => 'const pool=' + JSON.stringify(src) + ';')
if (review) {
  const scripts = Array.from(result.matchAll(/<script>([\s\S]*?)<\/script>/g))
  assert.equal(scripts.length, 1)
  const digest = createHash('sha256').update(scripts[0][1]).digest('base64')
  result = result
    .replace("script-src 'unsafe-inline'", "script-src 'sha256-" + digest + "'")
    .replace("img-src 'self' data:", 'img-src data:')
  assert(result.includes("script-src 'sha256-") && result.includes('img-src data:'))
}
const destination = process.argv[2]
assert.ok(destination?.endsWith('.html'), 'Pass an unused .html output filename.')
await writeFile(destination, result, { flag: 'wx' })
console.log(Object.keys(src).length + ' views packaged.')
