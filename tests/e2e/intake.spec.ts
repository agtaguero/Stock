import { test, expect, type Page, type Locator } from '@playwright/test'
import { at, demo, launch, moment, resize, screen } from './fixture'

const notes = [
  ['L10', '10:34:08', '大单监控', '38%，平时 22%'],
  ['L12', '10:41:02', '涨幅榜', '前 50'],
  ['L15', '11:02:01', '成交额榜', '前 100'],
  ['L22', '13:25:33', '量价扫描', '盘中新高 35.82 元'],
  ['L26', '14:02:01', '大单监控', '大单占比回落'],
  ['L31', '15:02:00', '收盘统计', '255,136 手'],
]

async function openLedger(page: Page) {
  await demo(page)
  await moment(page, '收盘后 17:20')
  await at(page, 'DEMO01', '17:20:00')
  await page.keyboard.press('Control+2')
  await page.locator('#team-origin').click()
  await expect(page.locator('.origin-count').first()).toHaveText(/31 条线索.*新立题 5.*并入 18.*暂放 8/)
  await expect(page.locator('.origin-count').last()).toHaveText(
    /12 件工作.*早上排好 6.*新立 5.*唤醒旧题 1/,
  )
}

async function targets(page: Page) {
  await expect(page.locator('.origin-point')).toHaveCount(14)
  await expect(page.locator('.origin-joint')).toHaveCount(6)
  for (const selector of ['.origin-point, .origin-joint', '.lead-increments button']) {
    const errors = await page.locator(selector).evaluateAll(elements =>
      elements.flatMap((node, i) => {
        const b = node.getBoundingClientRect()
        const overlaps = elements.some((el, j) => {
          if (j >= i) return false
          const other = el.getBoundingClientRect()
          return other.x < b.right && other.right > b.x && other.y < b.bottom && other.bottom > b.y
        })
        return b.width < 24 || b.height < 24 || overlaps ? [[i, b.width, b.height, overlaps]] : []
      }),
    )
    expect(errors).toEqual([])
  }
}

async function geometry(point: Locator) {
  const rect = await point.boundingBox()
  if (!rect) throw Error('控件不可见')
  return { ...rect, center: rect.y + rect.height / 2 }
}

test('线索去向在收到时不含未来派工，唤醒保留旧判断', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('origin'))
  try {
    await resize(app, page, 1440, 940)
    await openLedger(page)
    const original = page.locator('.origin-preview')
    await expect(original).toContainText('两件事之间的因果关系待证')
    await screen(page, 'origin-wide')
    await expect(page.locator('.origin-topic')).toHaveCount(12)
    await expect(page.locator('.origin-loose .origin-point')).toHaveCount(8)
    await page.locator('[data-note="L04"]').click()
    await expect(original).toContainText('缺独立来源')
    await expect(original).toContainText('12 月 31 日收盘失效')
    await page.locator('[data-note="L20"]').click()
    await expect(original).toContainText('原判断仍封存')
    await expect(original).toContainText('11 月 18 日')
    await page.locator('[data-note="L09"]').click()
    await original.getByRole('button', { name: '回到收到它的那一刻' }).click()
    await at(page, 'DEMO01', '10:33:01')
    await expect(page.locator('.origin-count').first()).toHaveText(
      /9 条线索.*新立题 2.*并入 4.*暂放 2.*尚未分派 1/,
    )
    await expect(page.locator('.origin-count').last()).toContainText('8 件工作')
    await expect(original).toContainText('提醒刚送到总监')
    await expect(original).toContainText('发生 10:33:00')
    await expect(page.locator('.origin-sheet')).not.toContainText(
      /10:33:05|放量能持续吗|大单监控|35.82|唤醒旧题 1/,
    )
    await screen(page, 'origin-early')
    await page.keyboard.press('Escape')
    await expect(page.locator('#team-origin')).toBeFocused()
    await page.keyboard.press('Shift+ArrowRight')
    await at(page, 'DEMO01', '10:33:05')
    await page.locator('#team-origin').click()
    await expect(original).toContainText('A、B 队跟踪')
    await expect(original).toContainText('A 队查订单')
    await expect(page.locator('[data-topic="CY"] button')).toHaveCount(1)
  } finally {
    await close()
  }
})

test('线索去向 R3 六条逐一定位，实点中心边缘与空隙，三次 Esc 归位', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('origins'))
  try {
    await resize(app, page, 1366, 900)
    await openLedger(page)
    const point = page.locator('[data-note="L09"]')
    const joint = page.getByRole('button', { name: '澄远动力，并入 6 条', exact: true })
    const stack = page.locator('.lead-stack')
    const detail = page.locator('.lead-record')
    await targets(page)
    await page.locator('[data-note="L03"]').click()
    const p = await geometry(point)
    const j = await geometry(joint)
    expect(j.x - p.x - p.width).toBeGreaterThan(2)
    await page.mouse.click(p.x + p.width - 1.5, p.center)
    await expect(point).toHaveAttribute('aria-pressed', 'true')
    await page.mouse.click((p.x + p.width + j.x) / 2, p.center)
    await expect(point).toHaveAttribute('aria-pressed', 'true')
    await expect(stack).toHaveCount(0)
    await page.mouse.click(j.x + 1.5, j.center)
    await expect(stack).toBeVisible()
    await expect(stack.locator('button[data-merge]')).toHaveCount(6)
    await screen(page, 'origin-list')
    await targets(page)
    for (const [i, [id, time, source, text]] of notes.entries()) {
      const row = stack.locator('[data-merge="' + id + '"]')
      if (i) await page.keyboard.press('ArrowRight')
      await expect(row).toBeFocused()
      await expect(row).toHaveAttribute('aria-pressed', 'true')
      await expect(row).toContainText(time)
      await expect(row).toContainText(source)
      await expect(row).toContainText(text)
      await page.keyboard.press('Enter')
      await expect(detail.locator('article')).toHaveAttribute('data-lead', id)
      await expect(detail).toContainText(source)
      await expect(detail).toContainText(text)
      await expect(detail).toContainText('同题归并')
      await page.keyboard.press('Escape')
      await expect(row).toBeFocused()
    }
    await page.keyboard.press('ArrowLeft')
    await expect(stack.locator('[data-merge=L26]')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(joint).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('#team-origin')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.locator('#team-brief')).toBeFocused()
    // Delayed focus recovery must not undo a rapid Tab, even one made
    // after the dialog closes but before the next animation frame.
    await page.locator('#team-origin').click()
    await expect(point).toBeVisible()
    await page.evaluate(() => {
      document.getElementById('team-origin')!.addEventListener(
        'focus',
        () => {
          queueMicrotask(() => document.getElementById('team-brief')!.focus())
        },
        { once: true },
      )
    })
    await page.keyboard.press('Escape')
    await page.evaluate(
      () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    )
    await expect(page.locator('#team-brief')).toBeFocused()
    await resize(app, page, 426, 680)
    await page.locator('#team-origin').click()
    await point.click()
    await expect(detail).toContainText('立题前的四项检查')
    await page.keyboard.press('Escape')
    await joint.click()
    await stack.locator('[data-merge=L10]').click()
    await expect(detail).toContainText('38%，平时 22%')
    await screen(page, 'origin-small')
    await expect(page.locator('.origin-preview button')).toBeHidden()
    await expect(page.locator('.lead-record button.button')).toBeVisible()
    await targets(page)
    expect(
      await page
        .locator('.sheet-body')
        .evaluateAll(elements => elements.map(n => n.scrollWidth - n.clientWidth).filter(w => w > 1)),
    ).toEqual([])
    await page.keyboard.press('Escape')
    await expect(stack.locator('[data-merge=L10]')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(joint).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('#team-origin')).toBeFocused()
  } finally {
    await close()
  }
})

test('线索去向 暂放只抽查到期记录，复核结果到时才显示', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('sample'))
  try {
    await resize(app, page, 1366, 900)
    await openLedger(page)
    const trigger = page.getByRole('button', { name: '暂放抽查', exact: true })
    const review = page.locator('.origin-audit')
    await trigger.click()
    await expect(review).toContainText('到期 14 条，抽查 10 条')
    await expect(review).toContainText('另有 10 条仍在观察')
    await expect(review.locator('.audit-entries details')).toHaveCount(10)
    await review.getByRole('button', { name: '漏选 2' }).click()
    await expect(review.locator('.audit-entries details')).toHaveCount(2)
    const entry = review.locator('[data-audit="H12"]')
    await entry.locator('summary').press('Enter')
    await expect(entry).toContainText('先比对批号与规格')
    await screen(page, 'origin-audit')
    await resize(app, page, 426, 680)
    await entry.locator('section').evaluate(n => n.scrollIntoView({ block: 'nearest' }))
    await screen(page, 'origin-audit-small')
    expect(
      await review.locator('.sheet-body').evaluate(n => n.scrollWidth - n.clientWidth),
    ).toBeLessThanOrEqual(1)
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Escape')
    await resize(app, page, 1366, 900)
    await page.locator('#time-display').click()
    await page.getByLabel('回看时间').fill('16:30:00')
    await page.getByRole('button', { name: '开始回看', exact: true }).click()
    await at(page, 'DEMO01', '16:30:00')
    await page.locator('#team-origin').click()
    await trigger.click()
    await expect(review).toContainText('尚未复核')
    await expect(review.locator('[data-audit="H12"]')).toContainText('待复核')
    await expect(review.locator('.audit-filters')).toHaveCount(0)
    await expect(review).not.toContainText('先比对批号与规格')
  } finally {
    await close()
  }
})

test('线索去向 四队同题的经理意见只在截止时拆开，迟交另存并能按时刻往返', async ({}, info) => {
  const { app, page, close } = await launch(info.outputPath('round'))
  try {
    await resize(app, page, 1440, 960)
    await openLedger(page)
    const enter = page.locator('.origin-ledger').getByRole('button', { name: '四队独立意见' })
    const board = page.locator('.opinion-sheet')
    const card = (team: string) => board.locator('[data-team="' + team + '"]')
    await enter.click()
    await board.getByRole('button', { name: '澄远动力' }).click()
    await expect(board).toContainText('3 队参与 · 2 队按时提交')
    await expect(card('A')).toContainText('继续观察')
    await expect(card('B')).toContainText('1.5%')
    await expect(card('B')).toContainText('DeepSeek · 15:54 登记')
    await expect(card('B')).toContainText('扣费后不超过同一基准')
    await expect(card('B').locator('dt')).toHaveCount(7)
    await expect(card('C')).toContainText('16:41 迟交')
    await expect(card('D')).toContainText('未研究')
    await expect(board).toContainText('17:00 后续讨论')
    await screen(page, 'seal-open')
    await board.getByRole('button', { name: '回到 16:05' }).click()
    await at(page, 'DEMO01', '16:05:00')
    await expect(board).toContainText('还有 15 分钟拆开')
    await expect(card('A')).toContainText('16:02 提交')
    await expect(card('B')).toContainText('尚未提交')
    await expect(card('C')).toContainText('尚未提交')
    await expect(board).not.toContainText(
      /迟交|缺报。截止|1.5%|B-2|反对加仓|4.2%|DeepSeek|暂不买入|16:19|总监判断|值得验证/,
    )
    await expect(board.locator('dl')).toHaveCount(0)
    await screen(page, 'seal-hidden')
    await board.getByRole('button', { name: '跳到 16:20 拆开时' }).click()
    await at(page, 'DEMO01', '16:20:00')
    await expect(board).toContainText('16:20 总监判断')
    await expect(board).toContainText('主模拟账户有效目标 0')
    await expect(card('B')).toContainText('值得验证')
    await expect(card('C')).toContainText('缺报')
    await expect(card('C')).not.toContainText('16:41')
    await expect(board).not.toContainText('17:00 后续讨论')
    await board.getByRole('button', { name: '海川精工' }).click()
    await expect(card('A')).toContainText('明确反对')
    await expect(board.locator('.opinion-grid section').nth(1)).toHaveAttribute('data-team', 'C')
    await expect(card('C')).toContainText('13.6%')
    await expect(card('C')).toContainText('通义千问 · 13:58 登记')
    await expect(card('C')).toContainText('超出 1.6 个百分点，整笔退回')
    await expect(board).toContainText('14:31 总监判断')
    await expect(board).toContainText('单只 12%')
    await screen(page, 'seal-counter')
    await board.getByRole('button', { name: '回到 14:24 拆开时' }).click()
    await at(page, 'DEMO01', '14:24:00')
    await expect(board).toContainText('尚无总监判断')
    await expect(board).not.toContainText(/14:31|14:38|澄远动力/)
    await expect(board).toContainText('14:20 检查')
    await board.getByRole('button', { name: '回到 14:20 检查时' }).click()
    await at(page, 'DEMO01', '14:20:00')
    await expect(card('C')).toContainText('14:19 提交')
    await expect(board).not.toContainText(/明确反对|13.6%|1.6 个百分点|检查时|退回|单只 12%/)
    await board.getByRole('button', { name: '跳到 14:24 拆开时' }).click()
    await at(page, 'DEMO01', '14:24:00')
    await expect(card('A')).toContainText('明确反对')
    await resize(app, page, 426, 680)
    await card('A').scrollIntoViewIfNeeded()
    await screen(page, 'seal-small')
    expect(
      await board.locator('.sheet-body').evaluate(n => n.scrollWidth - n.clientWidth),
    ).toBeLessThanOrEqual(1)
    await board.getByRole('button', { name: '看 17:20 归档' }).click()
    await at(page, 'DEMO01', '17:20:00')
    await expect(board).toContainText('14:31 总监判断')
    await page.keyboard.press('Escape')
    await expect(enter).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('#team-origin')).toBeFocused()
    await page.locator('#team-seals').click()
    await expect(board).toContainText('16:41 迟交')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.locator('.team-list')).toContainText('继续观察')
    await expect(page.locator('.team-list')).toContainText('缺报')
  } finally {
    await close()
  }
})
