import { test } from 'node:test'
import assert from 'node:assert/strict'
import { align } from './frame-monitor.mjs'

const clock = {
  first: { origin: 1730000000000, start: 200.5, wall: 1730000000201 },
  last: { origin: 1730000000000, start: 2501, wall: 1730000002501 },
  entries: [
    [
      [100, 80],
      [2300, 100],
      [1190.2, 80],
      [2600, 90],
    ],
    [[1210, 55]],
  ],
}
const stamps = [
  { name: 'StockWatchStart', pid: 3, tid: 8, ts: 9000000 },
  { name: 'StockWatchStart', pid: 7, tid: 9, ts: 9000000 },
  { name: 'StockWatchStop', pid: 7, tid: 9, ts: 11300000 },
]
const ipc = [{ ipc: 1730000001200 }, { ipc: 1730000002202 }]
const gc = { name: 'MinorGC', pid: 7, tid: 9, ts: 10000500, dur: 9500, before: 3000, after: 2000 }
const measure = (marks, events = []) => align(clock, marks, 7, events, ipc, 1730000000202)

test('keep only relative times from the measured renderer and its main thread', () => {
  const input = [
    { ...gc, tid: 3 },
    { ...gc, pid: 5 },
    { ...gc, ts: 8999500 },
    { ...gc, ts: 11300500 },
    { ...gc, name: 'MajorGC', ts: 11000000, dur: 11020, before: null },
    { ...gc, ts: 10050000 },
    gc,
  ]
  assert.deepEqual(measure(stamps, input), {
    sent: [0, 1002],
    begin: -999.5,
    end: 1301,
    drift: 0.5,
    offset: [0.5, 0],
    treeStart: -998,
    tasks: [
      [-9.8, 80],
      [1100, 100],
    ],
    animation: [[10, 55]],
    minor: [
      [1, 9.5, 3000, 2000],
      [50.5, 9.5, 3000, 2000],
    ],
    major: [[1000.5, 11, null, 2000]],
  })
})

test('require one matching start and end on the same thread in chronological order', () => {
  assert.throws(() => measure(stamps.slice(0, 2)))
  assert.throws(() => measure([...stamps, stamps[1]]))
  assert.throws(() => measure([...stamps.slice(0, 2), { ...stamps[2], tid: 8 }]))
  assert.throws(() => measure([...stamps.slice(0, 2), { ...stamps[2], ts: stamps[1].ts }]))
})
