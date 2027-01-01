import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homeFailureCategory } from '../../packages/contracts/online.ts'
import { checkHomeAlert } from './home-check.mjs'

const categories = [
  'offline',
  'dns',
  'proxy',
  'certificate',
  'disconnected',
  'unreachable',
  'before-response',
  'reading',
  'start-timeout',
  'read-timeout',
  'denied',
  'service',
  'symbol',
  'clock',
  'busy',
  'limit',
  'network',
  'timeout',
  'cancelled',
  'upstream',
  'unavailable',
  'format',
  'empty',
  'page-check',
]
test('only exact categories can cross the installation log boundary', () => {
  for (const value of categories) assert.equal(homeFailureCategory(value), value)
  for (const input of [
    null,
    undefined,
    1,
    true,
    ['dns'],
    { toString: () => 'denied' },
    'constructor',
    'toString',
    '__proto__',
    'NETWORK',
    'limit 000001',
    'service\nPRIVATE',
    'dns ',
    '',
    '600667.SH',
  ]) {
    assert.equal(homeFailureCategory(input), 'unclassified')
  }
})

function board(value) {
  return {
    getByRole(role) {
      assert.equal(role, 'alert')
      return {
        count: async () => (value === undefined ? 0 : 1),
        first: () => ({
          getAttribute: async field => {
            assert.equal(field, 'data-quote-issue')
            return value
          },
        }),
      }
    },
  }
}

test('alerts fail the manual check and never read the message or log unknown values', async t => {
  const log = t.mock.method(console, 'error', () => {})
  for (const stage of ['first', 'home', 'refresh']) {
    await checkHomeAlert(board(undefined), stage)
    for (const value of ['before-response', 'service', 'page-check', null, 'dns\nPRIVATE']) {
      await assert.rejects(checkHomeAlert(board(value), stage), /no verification/)
    }
  }
  await assert.rejects(checkHomeAlert(board('dns'), 'PRIVATE'), /unknown check/)
  assert.deepEqual(
    log.mock.calls.map(c => c.arguments),
    ['First query', 'Favorites', 'Manual refresh'].flatMap(stage =>
      ['before-response', 'service', 'page-check', 'unclassified', 'unclassified'].map(reason => [
        stage,
        'stopped',
        reason,
      ]),
    ),
  )
})
