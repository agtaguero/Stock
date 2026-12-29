import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { createInterface } from 'node:readline'

export interface Tick {
  at: string
  sequence: number
  started: number
  finished: number
  price: number
  thread_ms: number
  wall_ms: number
}

export async function remote(
  root: string,
  cert: string,
  key: string,
  auth: string,
  port = 0,
  trace?: (tick: Tick) => void,
) {
  const packed = !trace && process.env.GUANCHAO_APP
  const file = packed
    ? join(dirname(packed), 'resources/backend/stock-server')
    : resolve('.venv/bin/python')
  const args = packed ? [] : ['-m', trace ? 'tests.performance.tick_probe' : 'apps.server']
  args.push(
    '--data-dir',
    root,
    '--port',
    String(port),
    '--token-file',
    auth,
    '--cert',
    cert,
    '--key',
    key,
  )
  const child = spawn(file, args, {
    env: { PATH: process.env.PATH, HOME: root, LANG: 'C.UTF-8', PYTHONTZPATH: '' },
    stdio: 'pipe',
  })
  if (trace) {
    const events = createInterface({ input: child.stderr })
    events.on('line', line => {
      if (line.startsWith('TIMING ')) trace(JSON.parse(line.slice(7)))
    })
  } else child.stderr.resume()
  const lines = createInterface({ input: child.stdout })
  let timer: ReturnType<typeof setTimeout> | undefined
  const ready = await new Promise<{ port: number; instance: string }>((done, fail) => {
    timer = setTimeout(() => {
      child.kill()
      fail(new Error('TLS service not ready'))
    }, 18000)
    child.once('error', fail)
    child.once('exit', () => fail(new Error('TLS service exited before readiness')))
    lines.once('line', line => done(JSON.parse(line)))
  }).finally(() => {
    clearTimeout(timer)
    lines.close()
  })
  return {
    ready,
    available: Date.now(),
    child,
    stop: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const closed = once(child, 'exit')
        child.kill('SIGTERM')
        await closed
      }
    },
  }
}

export async function credentials(root: string) {
  await mkdir(root, { recursive: true })
  const cert = join(root, 'cert.pem'),
    key = join(root, 'key.pem'),
    auth = join(root, 'token')
  // Ephemeral trust limited to this one test instance, never a system trust exception.
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-days',
      '1',
    ],
    { stdio: 'ignore' },
  )
  const secret = randomBytes(36).toString('base64url')
  await writeFile(auth, secret, { mode: 0o600 })
  const data = join(root, 'remote-db')
  return { cert, key, auth, secret, data }
}
