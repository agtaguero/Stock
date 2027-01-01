import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pacedWindows, windows } from './basis-windows.mjs'

for (const venue of ['SH', 'SZ']) {
  test(venue + ' waits after both completed checks, without changing dates or order', async () => {
    const times = []
    const pause = async ms => {
      times.push(['wait', ms])
    }
    for await (const [i, day] of pacedWindows(venue, pause)) {
      times.push([i, ...day])
    }
    const [a, b, c] = windows(venue)
    assert.deepEqual(times, [
      [0, ...a],
      [1, ...b],
      ['wait', 62000],
      [2, ...c],
    ])
  })
  test(venue + ' does not wait, continue or retry on early exit', async () => {
    const run = pacedWindows(venue, () => assert.fail('unexpected call'))
    for await (const [i] of run) {
      if (i === 1) break
    }
    assert.equal((await run.next()).done, true)
  })
}
test('rejects an unknown market before using any time', async () => {
  await assert.rejects(
    pacedWindows('unlisted', () => assert.fail('unexpected call')).next(),
    /unknown market/,
  )
})
