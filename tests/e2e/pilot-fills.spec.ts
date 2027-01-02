import { expect, test, type Page } from '@playwright/test'
import { launch, resize, screen } from './fixture'

const files = ['plans', 'prints', 'views', 'actions'].map(
  name => 'docs/evidence/p2/cohort-' + name + '.csv',
)
const pilot = (page: Page) => page.getByRole('dialog', { name: '投研演练', exact: true })
const button = (page: Page, name: string) => pilot(page).getByRole('button', { name, exact: true })
async function open(page: Page) {
  await page.getByRole('button', { name: /投研演练/ }).click()
  const dialog = pilot(page)
  await expect(dialog.locator('.pilot-status b')).toBeVisible()
  await dialog.getByRole('tab', { name: '模拟月报', exact: true }).click()
  await button(page, '第二路提醒').click()
  await button(page, '看后决定').click()
  const root = dialog.getByRole('region', { name: '第二路提醒', exact: true })
  const control = (name: string) => button(page, name)
  const input = (name: string) => root.getByRole('textbox', { name, exact: true })
  const select = (name: string, value: string) =>
    root.getByRole('combobox', { name, exact: true }).selectOption(value)
  const row = async (index: number, t: string, shares: string, price: string) => {
    const prefix = '第 ' + index + ' 笔成交'
    await input(prefix + '时间').fill(t)
    await input(prefix + '股数').fill(shares)
    await input(prefix + '单价（元）').fill(price)
  }
  const review = root.getByRole('group', { name: '待确认的逐笔汇总', exact: true })
  const csv = root.locator('input[type=file]')
  const card = root.locator('.qr-pa-choice')
  return { root, control, input, select, row, review, csv, card }
}

test('本人逐笔成交须手动确认，原决定只保留整单汇总，不写投研状态或浏览器存储', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('personal-fills'))
  try {
    await resize(app, page, 1440, 960)
    const { root, control, input, select, row, review, csv, card } = await open(page)
    const snapshot = () =>
      page.evaluate(async () => ({
        service: await window.guanchao.pilot(),
        browser: JSON.stringify([localStorage, sessionStorage]),
      }))
    const before = await snapshot()
    await control('用本人记录').click()
    await csv.setInputFiles(files.slice(0, 3))
    await expect(card).toContainText('未记录')
    await control('填写或更改此条').press('Enter')
    await select('本人参考渠道', 'phone')
    await select('决定类别', 'order')
    await input('决定时间').fill('093111')
    await input('记下决定').fill('09:42:40')
    await control('逐笔填成交').press('Space')
    await expect(input('自记委托股数')).toBeFocused()
    await input('自记委托股数').fill('500')
    await row(1, '093130', '100', '20.30')
    await control('添加一笔').press('Enter')
    await expect(input('第 2 笔成交时间')).toBeFocused()
    await row(2, '09:33:05', '200', '20.36')
    await control('核对逐笔汇总').press('Enter')
    await expect(review).toBeFocused()
    await expect(review).toContainText('待核')
    await expect(control('查看决定表文本')).toHaveCount(0)
    await input('整单交易费（元）').fill('5.09')
    await expect(review).toHaveCount(0)
    await control('核对逐笔汇总').press('Enter')
    await expect(review).toBeFocused()
    await expect(review).toContainText('部分成交')
    await expect(review).toContainText('6,102.00 元')
    await expect(review).toContainText('20.340 元 / 股')
    await expect(review).toContainText('5.09 元')
    await screen(page, 'fills-desktop')
    await page.keyboard.press('Tab')
    await expect(control('确认汇总并记入本页')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(control('填写或更改此条')).toBeFocused()
    await expect(root.locator('.qr-pf-row')).toHaveCount(0)
    await expect(card).toContainText('20.340 / 20.470')
    await expect(card).toContainText('−0.130 元 / 股')
    await control('查看决定表文本').click()
    const text = await input('本人决定 CSV').inputValue()
    expect(text.split('\n')[1]).toBe('S019,P001,1,2027-01-04,buy,phone,order,71,760,500,300,610200,509')
    expect(text).not.toMatch(/093130|09:33:05|20\.30|20\.36/)
    await control('清除本页').press('Enter')
    await expect(root.locator('.qr-pa-panel')).toHaveCount(0)
    await control('返回送达对照').click()
    expect(await snapshot()).toEqual(before)
  } finally {
    await close()
  }
})

test('逐笔编辑深色大字提示错序，换计划或重选文件后旧确认无法写回', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('personal-fills-small'))
  try {
    await expect(page.getByRole('button', { name: /投研演练/ })).toBeVisible()
    await page.keyboard.press('Control+,')
    await page.getByRole('radio', { name: '深色' }).click()
    await page.getByRole('radio', { name: '130%' }).click()
    await page.keyboard.press('Escape')
    await resize(app, page, 434, 776)
    const { root, control, input, select, row, review, csv, card } = await open(page)
    await control('用本人记录').click()
    await csv.setInputFiles(files)
    await control('填写或更改此条').click()
    await control('逐笔填成交').click()
    await expect(input('整单交易费（元）')).toHaveValue('')
    await row(1, '093200', '100', '20.32')
    await control('添加一笔').click()
    await row(2, '093150', '400', '20.37')
    await control('核对逐笔汇总').click()
    await expect(input('第 2 笔成交时间')).toBeFocused()
    await expect(input('第 2 笔成交时间')).toHaveAccessibleDescription(/上一笔/)
    await expect(input('第 1 笔成交股数')).toHaveValue('100')
    await expect(review).toHaveCount(0)
    await input('第 2 笔成交时间').fill('093200')
    await input('整单交易费（元）').fill('0')
    await control('核对逐笔汇总').click()
    await expect(review).toContainText('全部成交')
    await expect(review).toContainText('0.00 元')
    expect(
      await root
        .locator('.qr-pa-edit')
        .evaluate(n =>
          [n, ...n.querySelectorAll('div,label,button')].every(e => e.scrollWidth <= e.clientWidth + 1),
        ),
    ).toBe(true)
    await screen(page, 'fills-dark-small')
    const prior = await control('确认汇总并记入本页').elementHandle()
    await select('逐份核对', '1')
    await expect(card).toContainText('P002')
    await expect(review).toHaveCount(0)
    await prior.evaluate(element => (element as HTMLButtonElement).click())
    await prior.dispose()
    await select('逐份核对', '0')
    await expect(card).toContainText('6,102.00 元 / 5.09 元')
    await control('填写或更改此条').click()
    await control('逐笔填成交').click()
    await row(1, '093200', '500', '20.37')
    await control('核对逐笔汇总').click()
    await expect(review).toBeVisible()
    await csv.setInputFiles(files.slice(0, 3))
    await expect(review).toHaveCount(0)
    await expect(card).toContainText('未记录')
    await expect(root.locator('.qr-pf-row')).toHaveCount(0)
    await expect(control('确认汇总并记入本页')).toHaveCount(0)
    await control('返回送达对照').click()
    await button(page, '第二路提醒').click()
    await button(page, '看后决定').click()
    await expect(control('用本人记录')).toBeVisible()
    await expect(root.locator('.qr-pa-edit')).toHaveCount(0)
    await expect(control('查看决定表文本')).toHaveCount(0)
  } finally {
    await close()
  }
})
