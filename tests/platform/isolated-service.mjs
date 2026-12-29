// Call only with a fresh, dedicated temp root. Never connect to an existing user service.
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'
import WebSocket from 'ws'

export async function freeze(proc, seconds) {
  const state = async () =>
    /^State:\s+T\s/m.test(await readFile('/proc/' + proc.pid + '/status', 'utf8'))
  assert.equal(proc.exitCode, null)
  assert.ok(proc.kill('SIGSTOP'))
  try {
    for (let i = 0; i < 50 && !(await state()); i++) await wait(20)
    assert.ok(await state())
    const began = performance.now()
    await wait(seconds * 1000)
    assert.ok(await state())
    return Math.round(performance.now() - began)
  } finally {
    assert.ok(proc.kill('SIGCONT'))
  }
}

export const research = '/research'
export async function withIsolatedService(bin, temp, folder, test) {
  const path = name => join(temp, name)
  const env = { HOME: temp, PATH: process.env.PATH, LANG: 'C.UTF-8', PYTHONTZPATH: '' }
  const token = randomBytes(36).toString('base64url')
  const auth = path(randomUUID())
  await writeFile(auth, token, { mode: 0o600 })
  const proc = spawn(bin, ['--data-dir', path(folder), '--token-file', auth, '--port', '0'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  proc.stderr.resume()
  const lines = createInterface({ input: proc.stdout })
  try {
    const signal = AbortSignal.timeout(25000)
    const [line] = await Promise.race([
      once(lines, 'line', { signal }),
      once(proc, 'exit', { signal }).then(() => {
        throw new Error('Isolated stock-server stopped before startup')
      }),
    ])
    const { port, instance } = JSON.parse(line)
    assert.ok(Number.isSafeInteger(port) && port > 0)
    const controller = randomUUID()
    const url = 'http://127.0.0.1:' + port + '/v1'
    assert.equal((await fetch(url + '/health', { signal: AbortSignal.timeout(6000) })).status, 401)
    async function api(route, body, method = 'GET', headers = {}) {
      const response = await fetch(url + route, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: 'Bearer ' + token,
          'X-Stock-Window': controller,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      assert.equal(response.status, 200, route + ' returned ' + response.status)
      assert.equal(response.headers.get('X-Stock-Instance'), instance)
      return response.json()
    }
    const health = await api('/health')
    assert.equal(health.instance, instance)
    assert.ok(!health.ai && !health.trading)
    // Own the URL and credentials here. Tests cannot ask to pause a PID or
    // subscribe to a service outside this one disposable server.
    const stream = ({ dataset, sequence }) => {
      const query = new URLSearchParams({
        dataset,
        after: String(sequence),
        library: 'demo',
        session: instance,
      })
      return new WebSocket('ws://127.0.0.1:' + port + '/v1/stream?' + query, {
        headers: { Authorization: 'Bearer ' + token },
        followRedirects: false,
        perMessageDeflate: false,
        maxPayload: 1024 * 1024,
        handshakeTimeout: 6000,
      })
    }
    await test(api, health, proc, stream)
  } finally {
    lines.close()
    if (proc.exitCode === null && proc.signalCode === null) {
      const exit = once(proc, 'exit')
      proc.kill('SIGTERM')
      const force = setTimeout(() => proc.kill('SIGKILL'), 12000)
      try {
        await exit
      } finally {
        clearTimeout(force)
      }
    }
  }
}
export const command = (api, state, action, options) =>
  api(
    research + '/commands',
    {
      action,
      database: state.database,
      location: 'server',
      operation: randomUUID(),
      revision: state.plan.revision,
      ...(options ? { options } : {}),
    },
    'POST',
    { 'X-Stock-Database': state.database },
  )
