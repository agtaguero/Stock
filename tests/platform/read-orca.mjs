// Only accept what Orca sent to its speech backend, not raw accessibility events.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const text = readFileSync(join(process.env.HOME, 'speech.log'), 'utf8')
const lines = Array.from(text.matchAll(/^[\d:.]+ - SPEECH OUTPUT: '([^'\n]*)'/gm), ([, words]) => words)
function starts(clock) {
  return lines.findIndex(row => row.includes('月亮时间轴') && row.includes('2026-12-29 ' + clock))
}
const first = starts('10:32:59'),
  second = starts('10:33:00')
assert.ok(first >= 0 && second > first, 'Missing timeline or wrong order')
for (const [clock, start, end, lots, forbidden, state] of [
  ['10:32:59', first, second, '5,598 手', '5,642 手', '这一分钟还没收齐'],
  ['10:33:00', second, lines.length, '5,642 手', '5,598 手', '这一分钟刚收齐'],
]) {
  const frame = lines.slice(start, end)
  const quote = frame.findIndex(row =>
    ['澄远动力', 'DEMO01', '35.37 元', clock].every(term => row.includes(term)),
  )
  const status = frame.findIndex(row => row.includes(state))
  const volume = frame.findIndex(row => row.includes('10:32') && row.includes(lots))
  assert.ok(
    quote > 0 && status > quote && volume > status,
    'Missing quote, status or volume at ' + clock,
  )
  assert.ok(!frame.some(row => row.includes(forbidden)), 'Unexpected volume at ' + clock)
  console.log(JSON.stringify({ mode: 'x11', name: 'orca-speech-' + clock, ok: true }))
}

if (process.argv[2] === '--research') {
  const { checkResearch } = await import('./p1-speech.mjs')
  checkResearch(lines)
}
