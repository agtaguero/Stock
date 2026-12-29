import { expect, test } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { launch, at, demo } from './fixture'

async function remote(root: string, cert: string, key: string, auth: string, port = 0) {
  const packed = process.env.GUANCHAO_APP
  const file = packed
    ? join(dirname(packed), 'resources/backend/stock-server')
    : resolve('.venv/bin/python')
  const args = packed ? [] : ['-m', 'apps.server']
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

test('HTTPS and WSS preserve account isolation through rejection, reconnect and server exit', async ({}, info) => {
  const root = info.outputPath('separate')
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
  let server = await remote(data, cert, key, auth)
  const address = 'https://127.0.0.1:' + server.ready.port
  try {
    const { page, close } = await launch(info.outputPath('client'), cert)
    try {
      await demo(page)
      const local = await page.evaluate(() => window.guanchao.status())
      await page.locator('#settings-backend').click()
      await page.getByPlaceholder('https://host.example.org:9218').fill(address)
      await page.locator('input[type=password]').fill('invalid-test-token'.repeat(3))
      await page.getByRole('button', { name: '验证并连接' }).click()
      await expect(page.getByRole('alert')).toContainText('未获授权')
      expect((await page.evaluate(() => window.guanchao.status())).database).toBe(local.database)
      await page.locator('input[type=password]').fill(secret)
      await page.getByRole('button', { name: '验证并连接' }).click()
      await demo(page)
      const connected = await page.evaluate(() => window.guanchao.status())
      expect(connected.location).toBe('remote')
      expect(connected.database).not.toBe(local.database)
      expect(connected.instance).toBe(server.ready.instance)
      await page.getByRole('button', { name: '播放演示', exact: true }).click()
      const area = page.locator('.desktop')
      await expect(area).not.toHaveAttribute('data-at', '14:32:08')
      await server.stop()
      await expect(page.locator('.status-strip')).toBeVisible()
      const stoppedAt = await area.getAttribute('data-at')
      const previous = server.ready
      server = await remote(data, cert, key, auth, previous.port)
      expect(server.ready.instance).not.toBe(previous.instance)
      await expect(area).not.toHaveAttribute('data-at', stoppedAt!, { timeout: 15000 })
      expect((await page.evaluate(() => window.guanchao.status())).database).toBe(connected.database)
      await page.getByRole('button', { name: '暂停演示', exact: true }).click()
      await page.locator('#settings-backend').click()
      await page.getByRole('button', { name: '切换到本机' }).click()
      await demo(page)
      await at(page, 'DEMO01', '14:32:08')
      expect((await page.evaluate(() => window.guanchao.status())).database).toBe(local.database)
      expect(server.child.exitCode).toBeNull()
    } finally {
      await close()
    }
    expect(server.child.exitCode).toBeNull()
  } finally {
    await server.stop()
  }
})
