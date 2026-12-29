// This sampler lives outside Electron, on its own Node worker. The clock is
// relative to the driver process. A late timer is a hint of scheduling jitter,
// not evidence of its root cause. Keep a bounded list of the long intervals.
import { parentPort } from 'node:worker_threads'

const period = 10
const threshold = 25
let count = 0
let delayed = 0
let longest = 0
let last = performance.now()
const intervals = []
const round = t => Math.round(t * 100) / 100
const timer = setInterval(() => {
  const now = performance.now()
  const gap = now - last
  count++
  longest = Math.max(longest, gap)
  if (gap >= threshold) {
    delayed++
    if (intervals.length < 10000) intervals.push([round(last), round(now)])
  }
  last = now
}, period)
parentPort.once('message', () => {
  clearInterval(timer)
  parentPort.postMessage({
    period_ms: period,
    threshold_ms: threshold,
    count,
    delayed,
    max_ms: round(longest),
    truncated: delayed > intervals.length,
    intervals_ms: intervals,
  })
})
parentPort.postMessage('ready')
