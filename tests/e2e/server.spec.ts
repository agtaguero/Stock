import { expect, test } from '@playwright/test'
import { launch, at, demo } from './fixture'
import { credentials, remote } from './local-service'

test('HTTPS and WSS preserve account isolation through rejection, reconnect and server exit', async ({}, info) => {
  const root = info.outputPath('separate')
  const { cert, key, auth, secret, data } = await credentials(root)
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
      await page.locator('#settings-data').click()
      await page.getByRole('radio', { name: '本机接入' }).click()
      await expect(page.getByRole('dialog')).toContainText('不会转发到独立后台')
      await expect(page.locator('input[type=file]')).toHaveCount(0)
      const blocked = await page.evaluate(async () => {
        const p = window.guanchao
        return Promise.all(
          [
            p.dailyPreview(new Uint8Array([1])),
            p.incomeReview(new Uint8Array([1])),
            p.dailyCompareFiles(new Uint8Array([1]), new Uint8Array([2])),
            p.dailyBeginReview(new Uint8Array([1]), new Uint8Array([2])),
            p.dailyReviewPage('0'.repeat(32), { query: '', kind: 'different', page: 1 }),
            p.dailyEndReview('0'.repeat(32)),
            p.pilot(),
            p.pilotResources(),
            p.impactLimits(),
            p.pilotArchive(),
            p.pilotAt(1),
            p.dailyAsOf({ version: 1, symbol: '000001.SZ', start: '2025-12-01', end: '2025-12-29' }),
            p.dailyQuoteEvidence(new Uint8Array([1])),
            p.dailyQuoteFreshness(new Uint8Array([1])),
            p.dailyQuoteFreshnessSample(),
            p.dailyJointClocksSample(),
            p.dailyJointClocks(new Uint8Array([1]), new Uint8Array([2])),
            p.dailyQuotePairSample(),
            p.dailyQuotePairs(new Uint8Array([1]), new Uint8Array([2])),
            p.dailyEditions(),
            p.localProbe({ protocol: 'llamacpp', port: 18090, model: 'stock-local', enabled: true }),
          ].map(q =>
            q.then(
              () => '',
              e => String(e),
            ),
          ),
        )
      })
      for (const failure of blocked) expect(failure).toContain('请先切回本机后台')
      await page.keyboard.press('Escape')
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
