import { test } from 'node:test'
import assert from 'node:assert/strict'
import { waitForComparison, inspectBasis } from './inspect-basis.mjs'
import { backoffLabel, pacedWindows, windows } from './basis-windows.mjs'

test('log only bounded whole seconds left when the check finishes', () => {
  const now = Date.UTC(2027, 0, 2)
  assert.equal(backoffLabel(undefined, now), '')
  for (const [delta, seconds] of [
    [-1, 0],
    [0, 0],
    [1, 1],
    [999, 1],
    [1000, 1],
    [1001, 2],
    [86_400_000, 86_400],
  ]) {
    assert.equal(backoffLabel(now + delta, now), 'backoff ' + seconds + 's')
  }
})

test('never reflect untrusted clock values in a history check', () => {
  const now = Date.UTC(2027, 0, 2)
  const unreadable = { valueOf: () => assert.fail('unsafe conversion') }
  for (const raw of [
    null,
    '10\nPRIVATE',
    'https://invalid.test/',
    1n,
    NaN,
    Infinity,
    -1,
    1.5,
    unreadable,
  ]) {
    assert.equal(backoffLabel(raw, now), 'backoff unknown')
    assert.equal(backoffLabel(now, raw), 'backoff unknown')
  }
  assert.equal(backoffLabel(now + 86_400_001, now), 'backoff unknown')
})

test('respect the longer of the header and reply without issuing another request', async t => {
  const { QuoteReader } = await import('./activity-runtime.mjs')
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 2) })
  const [start, end] = windows('SH')[0]
  const pair = { symbol: '600667.SH', start, end }
  for (const [header, body, expected] of [
    [17, 4, 17],
    [8, 45, 45],
    [3, 90_000, 86_400],
  ]) {
    let calls = 0
    const reader = new QuoteReader(async () => {
      calls++
      return Response.json(
        { ok: false, retry_after_s: body, error: 'PRIVATE' },
        { headers: { 'Retry-After': String(header) } },
      )
    })
    const first = await reader.rangeAdjusted(pair)
    assert.equal(first.issue, 'upstream')
    assert.equal(backoffLabel(first.retryAt), 'backoff ' + expected + 's')
    t.mock.timers.tick(1_001)
    const blocked = await reader.rangeAdjusted(pair)
    assert.equal(blocked.issue, 'limit')
    assert.equal(backoffLabel(blocked.retryAt), 'backoff ' + (expected - 1) + 's')
    assert.equal(calls, 1)
  }
})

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

function receipt(issue, success = false) {
  const alert = {
    first() {
      return this
    },
    isVisible: async () => !success,
    getAttribute: async key => {
      assert.equal(key, 'data-quote-issue')
      return issue
    },
    innerText: async () => assert.fail('do not read the original message'),
  }
  const box = {
    getByRole: role => {
      assert.equal(role, 'alert')
      return alert
    },
  }
  const panel = {
    or(alt) {
      assert.equal(alt, alert)
      return this
    },
    first() {
      return this
    },
    waitFor: async options => assert.deepEqual(options, { state: 'visible', timeout: 22000 }),
    isVisible: async () => success,
  }
  return { box, panel }
}
test('stop at a visible two-day alert using reviewed categories only', async () => {
  for (const issue of [
    'denied',
    'service',
    'limit',
    'upstream',
    'clock',
    'cancelled',
    'empty',
    'format',
    'read-timeout',
    'start-timeout',
    'reading',
    'offline',
  ]) {
    const { box, panel } = receipt(issue)
    assert.equal(await waitForComparison(box, panel), issue)
  }
  for (const input of [
    undefined,
    null,
    '',
    false,
    'alert',
    'denied\nprivate',
    'https://invalid.test/',
    '__proto__',
    'sample response',
  ]) {
    const { box, panel } = receipt(input)
    assert.equal(await waitForComparison(box, panel), 'unclassified')
  }
  const { box, panel } = receipt('private exception', true)
  assert.equal(await waitForComparison(box, panel), null)
})
test('no stale classification when both targets have disappeared', async () => {
  const { box, panel } = receipt('denied', true)
  panel.isVisible = async () => false
  await assert.rejects(waitForComparison(box, panel), /disappeared/)
})
for (const category of ['choose', 'waiting', 'alert', 'coverage', 'fields']) {
  test('no retries, dates, values or exceptions in failed check at ' + category, async t => {
    const log = t.mock.method(console, 'error', () => {})
    const { box, panel } = receipt('denied', category !== 'alert')
    const privateData = 'private test-only details'
    let clicks = 0,
      selected = 0
    panel.count = async () => 0
    panel.locator = () => ({
      allTextContents: async () => (category === 'fields' ? ['title', 'a 1', 'b 2', 'c 3', 'd 2'] : []),
      first: () => ({ innerText: async () => '，1 项相同。另有 7 项与原价相同' }),
    })
    panel.getByRole = () => ({
      click: async () => {
        throw Error(privateData)
      },
    })
    if (category === 'waiting')
      panel.waitFor = async () => {
        throw Error(privateData)
      }
    const pair = windows('SH')[0]
    box.locator = () => ({
      first: () => ({ textContent: async () => pair.join(' 至 ') + ' api.ashareapi.com' }),
      click: async () => {},
    })
    const read = box.getByRole
    box.getByRole = role =>
      role === 'alert'
        ? read(role)
        : {
            click: async () => {
              clicks++
            },
          }
    const modal = {
      getByRole: role =>
        role === 'combobox'
          ? {
              selectOption: async () => {
                selected++
                if (category === 'choose') throw Error(privateData)
              },
            }
          : panel,
      locator: query => (query === '.paired-box' ? box : { allTextContents: async () => pair }),
    }
    await assert.rejects(inspectBasis(modal, 'SH'), { message: 'No verified daily comparison' })
    assert.equal(selected, 1)
    assert.equal(clicks, category === 'choose' ? 0 : 1)
    assert.deepEqual(
      log.mock.calls.map(c => c.arguments),
      [['Two-day comparison stopped', 1, category, category === 'alert' ? 'denied' : 'page-check']],
    )
  })
}
