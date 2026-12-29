// One worker per measured phase. The parent remains free to drive the desktop.
// Read only the PID tree of this launch. No PIDs or paths enter the report.
import assert from 'node:assert/strict'
import { parentPort, workerData } from 'node:worker_threads'
import { resources } from './linux.mjs'

const { pid, start } = workerData
assert(parentPort && Number.isSafeInteger(pid) && pid > 1 && typeof start === 'bigint')
const elapsed = () => Number((process.hrtime.bigint() - start) / 1000000n)
let timer,
  due = 5000
const samples = []
function read() {
  const ms = elapsed()
  if (ms < due) {
    schedule()
    return
  }
  const data = resources({ process: () => ({ pid }) })
  samples.push({ ms, ...data, cost_ms: elapsed() - ms })
  due += 10000
  schedule()
}
function schedule() {
  timer = setTimeout(read, Math.max(1, due - elapsed()))
}
schedule()
parentPort.once('message', end => {
  clearTimeout(timer)
  assert(Number.isSafeInteger(end) && end > 0)
  parentPort.postMessage({ duration_ms: end, samples: samples.filter(s => s.ms + s.cost_ms <= end) })
})
