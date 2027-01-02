import { test, expect, type Page, type Locator } from '@playwright/test'
import { launch, resize, screen } from './fixture'

const home = (page: Page) => page.getByRole('button', { name: /投研演练/ })
const dialog = (page: Page) => page.getByRole('dialog', { name: '投研演练', exact: true })
const radio = (page: Page, name: string) => dialog(page).getByRole('radio', { name, exact: true })
const record = (page: Page) => page.evaluate(() => window.guanchao.pilot())

async function open(page: Page) {
  await home(page).click()
  await expect(dialog(page).locator('.pilot-status b')).toBeVisible()
  await dialog(page).getByRole('tab', { name: '云端通道' }).click()
  await radio(page, '跨月恢复').click()
  await expect(dialog(page)).toContainText('仍有 3 笔待核')
  await radio(page, '三笔费用').press('ArrowRight')
  await expect(radio(page, '团队交接')).toBeFocused()
  const region = dialog(page).getByRole('region', { name: '跨年团队交接' })
  await expect(region).toContainText('同是 00:00:00，看提交顺序')
  return region
}

async function contained(page: Page) {
  await expect
    .poll(() =>
      dialog(page).evaluate(el =>
        Array.from(
          el.querySelectorAll(
            '.sheet-body,.pilot-scroll,.boundary-study,.boundary-study select,.boundary-study label,.boundary-study table,.boundary-study .cloud-recap,.boundary-study details',
          ),
        )
          .filter(node => node.scrollWidth > node.clientWidth + 1)
          .map(node => node.tagName + '.' + node.className),
      ),
    )
    .toEqual([])
}

function cells(section: Locator, name: string) {
  return section.getByRole('row').filter({ hasText: name }).getByRole('cell')
}

test('跨月团队交接在同一秒按提交顺序核账，晚到不补资格', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('cloud-boundaries'))
  try {
    await resize(app, page, 1364, 920)
    const region = await open(page)
    const original = await record(page)
    const result = region.getByRole('status')
    await expect(result).toContainText('B 经理无法复核')
    await expect(cells(region, '12 月已结')).toHaveText(['0.50', '1.70', '2.60'])
    await expect(cells(region, '1 月预占')).toHaveText(['3.50', '1.50', '0.00'])
    await expect(cells(region, '1 月可用')).toHaveText(['1.50', '3.50', '5.00'])
    await expect(cells(region, '待核席位')).toHaveText(['2 席', '1 席', '0 席'])
    await expect(result).toContainText('1 月已结 0.00 元')
    await contained(page)
    await screen(page, 'cloud-boundaries-desk')
    await region.getByLabel('B 反证计量').selectOption('before')
    await expect(result).toContainText('B 经理可复核')
    await expect(result).not.toContainText('可独立复核')
    await expect(cells(region, '12 月已结')).toHaveText(['1.70', '1.70', '2.60'])
    await region.getByLabel('D 反方计量').selectOption('early')
    await expect(result).toContainText('可独立复核')
    await region.getByLabel('使用时的许可').selectOption('revoked')
    await expect(result).toContainText('已撤权')
    await expect(result).not.toContainText('B 经理可复核')
    await expect(result).toContainText('可独立复核')
    await region.getByLabel('使用时的许可').selectOption('expired')
    await expect(result).toContainText('B 经理可复核')
    await expect(result).toContainText('许可到期')
    await region.getByLabel('使用时的许可').selectOption('stopped')
    await expect(result).not.toContainText('可复核')
    await expect(result).not.toContainText('可独立复核')
    await region.locator('summary').press('Enter')
    await expect(region).toContainText('C 队不可用 GPT')
    await expect(dialog(page)).toContainText('未转本机模型')
    await radio(page, '三笔费用').click()
    await expect(dialog(page)).toContainText('146.00 元')
    expect(await record(page)).toEqual(original)
  } finally {
    await close()
  }
})

test('深色大字窄窗的零元套餐仍保留待核席位，不改变其他演练', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('cloud-boundaries-small'))
  try {
    await expect(home(page)).toBeVisible()
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 426, 746)
    const region = await open(page)
    const original = await record(page)
    await region.getByLabel('B 研究计量').selectOption('missing')
    await region.getByLabel('B 反证计量').selectOption('early')
    await region.getByLabel('D 反方计量').selectOption('before')
    const result = region.getByRole('status')
    await expect(result).toContainText('仍有 1 笔待核')
    await expect(result).toContainText('可独立复核')
    await expect(result).not.toContainText('B 经理可复核')
    await expect(cells(region, '1 月预占')).toHaveText(['0.00', '0.00', '0.00'])
    await expect(cells(region, '待核席位')).toHaveText(['1 席', '1 席', '1 席'])
    await contained(page)
    await result.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await screen(page, 'cloud-boundaries-small')
    await region.locator('summary').press('Enter')
    await expect(region).toContainText('缺计量仍占一席')
    await contained(page)
    await radio(page, '用量月报').click()
    await expect(dialog(page)).toContainText('待核 1 笔')
    expect(await record(page)).toEqual(original)
  } finally {
    await close()
  }
})
