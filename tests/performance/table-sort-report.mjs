// Usage: node tests/performance/table-sort-report.mjs tests/performance/table-sort-desktop.jsonl
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const reversed = process.argv[3] === '--reverse'
assert.equal(process.argv.length, reversed ? 4 : 3)
const rows = readFileSync(process.argv[2], 'utf8')
  .trim()
  .split('\n')
  .map(s => JSON.parse(s))
assert.equal(rows.length, 16)
const ms = n => Math.round(n * 1000) / 1000000
function median(sample) {
  const data = sample.slice().sort((a, b) => a - b)
  return (data[Math.floor((data.length - 1) / 2)] + data[Math.floor(data.length / 2)]) / 2
}
function p95(sample) {
  return sample.slice().sort((a, b) => a - b)[Math.ceil(0.95 * sample.length) - 1]
}
for (const [index, r] of rows.entries()) {
  const pair = 1 + Math.floor(index / 2)
  const source =
    r.variant === 'a'
      ? '46cb1ec0463c38343caeef7ceb2656621f94ee6ed11219cf42d927e9e35a5999'
      : 'ca8cbe178d592e9f4a0d228bcb240598219987b1be4df7365721a3734fc01eaf'
  const orders =
    pair % 2 ? ['gains', 'declines', 'amount', 'code'] : ['declines', 'gains', 'amount', 'code']
  const firstA = index % 4 === 0 || index % 4 === 3
  assert.equal(r.variant, firstA !== reversed ? 'a' : 'b')
  assert.equal(r.source, source)
  assert.equal(r.input, '06de37c315087045b98a723d2e88570b3243502e5dc4133cca4e98adc0720220')
  assert.equal(r.electron, rows[0].electron)
  assert.equal(r.calls, 2)
  assert.equal(r.pair, pair)
  assert.deepEqual(r.orders, orders)
  assert.equal(r.samples.length, 12)
  for (const s of r.samples) {
    assert.deepEqual(Object.keys(s), orders)
    for (const v of Object.values(s)) {
      assert.equal(v.length, 2)
      assert.ok(v.every(Number.isSafeInteger) && v[0] > 0 && v[0] <= v[1])
    }
  }
}
console.log('order phase A B difference paired_AB paired_BA wins p95_A p95_B')
for (const key of rows[0].orders) {
  for (const [phase, what] of ['frame', 'change'].entries()) {
    const samples = variant =>
      rows.filter(r => r.variant === variant).map(r => r.samples.map(s => s[key][1 - phase]))
    const [a, b] = ['a', 'b'].map(samples)
    const x = a.map(median),
      y = b.map(median)
    const d = y.map((v, i) => v - x[i])
    const [ab, ba] = (reversed ? [1, 0] : [0, 1]).map(j => median(d.filter((_, i) => i % 2 === j)))
    console.log(
      key,
      what,
      ...[median(x), median(y), median(d), ab, ba].map(ms),
      d.filter(v => v < 0).length,
      ms(p95(a.flat())),
      ms(p95(b.flat())),
    )
  }
}
