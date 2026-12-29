// Suspend only a stock-server created in our disposable directory. No real
// account, network source, user process or pre-existing data directory.
import assert from 'node:assert/strict'
import { on } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { freeze, withIsolatedService } from './isolated-service.mjs'

assert.equal(process.platform, 'linux')
assert.equal(process.argv.length, 3, 'Pass the path to the isolated stock-server executable')
const bin = resolve(process.argv[2])
const root = await mkdtemp(join(tmpdir(), 'gc-playback-'))
const count = 18
const cut = 3
try {
  await withIsolatedService(bin, root, 'sandbox', async (api, original, proc, stream) => {
    const start = await api('/snapshot?at=17:19:42')
    assert.equal(start.sequence, 28200 - count)
    for (const pause of [0, 1250, 1350, 1650, 1850, 2250]) {
      const socket = stream(start)
      const stamps = []
      let stopped = 0
      const closed = new Promise(resolve => socket.once('close', code => resolve(code)))
      const signal = AbortSignal.timeout(40000)
      try {
        for await (const [buf] of on(socket, 'message', { signal, close: ['close'] })) {
          stamps.push(performance.now())
          const { delta } = JSON.parse(buf.toString())
          assert.equal(delta.dataset, start.dataset)
          assert.equal(delta.sequence, start.sequence + stamps.length)
          if (stamps.length === cut && pause) stopped = await freeze(proc, pause / 1000)
        }
        assert.equal(await closed, 1000)
      } finally {
        socket.terminate()
      }
      assert.equal(stamps.length, count)
      const health = await api('/health')
      assert.equal(health.subscriptions, 0)
      assert.equal(health.instance, original.instance)
      assert.equal(health.ai || health.trading || health.busy, false)
      const ms = n => Math.round(n * 1000) / 1000
      const gaps = stamps.slice(1).map((t, i) => ms(t - stamps[i]))
      const drift = stamps.slice(cut).map((t, i) => ms(t - stamps[cut - 1] - (i + 1) * 1000))
      console.log(
        JSON.stringify({ pause_ms: pause, stopped_ms: stopped, count, gaps_ms: gaps, drift_ms: drift }),
      )
    }
  })
} finally {
  await rm(root, { recursive: true, force: true })
}
